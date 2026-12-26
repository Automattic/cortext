import apiFetch from '@wordpress/api-fetch';
import { store as coreDataStore } from '@wordpress/core-data';
import { useDispatch, useRegistry, useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import { addAction } from '@wordpress/hooks';
import { __ } from '@wordpress/i18n';

import rebaseEdits from './rebaseEdits';

const POST_LOCK_HEARTBEAT_NUDGE_MS = 5000;
// Matches PostLocksController::HEARTBEAT_KEY. Core's `wp-refresh-post-lock`
// refreshes one post per heartbeat; this key carries every lock we hold.
const HEARTBEAT_KEY = 'cortext-refresh-post-locks';
const HEARTBEAT_NAMESPACE = 'cortext/post-locks';

// Every mounted usePostLock that holds or may hold a lock. One pair of
// heartbeat handlers serves them all: it sends every owned lock and hands
// each reply only to the instances editing that post.
const postLockInstances = new Set();
// The last nonce bundle sent for each post, so a lock that comes back after
// every instance let go of that post can still be released.
const sentPostLockUtils = new Map();
let heartbeatNudgeTimerId = null;
let hasHeartbeatHandlers = false;

function hasVisibleDocument() {
	return (
		typeof document === 'undefined' || document.visibilityState !== 'hidden'
	);
}

function ownedPostLocks() {
	const locks = new Map();
	for ( const { lockRef } of postLockInstances ) {
		const lock = lockRef.current;
		if ( lock?.activePostLock ) {
			locks.set( Number( lock.postId ), lock );
		}
	}
	return [ ...locks.values() ];
}

function isPostWanted( postId ) {
	for ( const { lockRef, wantedRef } of postLockInstances ) {
		if (
			Number( wantedRef.current ) === Number( postId ) ||
			Number( lockRef.current?.postId ) === Number( postId )
		) {
			return true;
		}
	}
	return false;
}

function sendPostLocks( data ) {
	const locks = ownedPostLocks();
	if ( locks.length === 0 ) {
		return;
	}

	for ( const lock of locks ) {
		sentPostLockUtils.set( Number( lock.postId ), lock.postLockUtils );
	}
	data[ HEARTBEAT_KEY ] = locks.map( ( lock ) => ( {
		post_id: lock.postId,
		lock: lock.activePostLock,
	} ) );
}

function receivePostLocks( data ) {
	const replies = data?.[ HEARTBEAT_KEY ];
	if ( ! Array.isArray( replies ) ) {
		return;
	}

	for ( const reply of replies ) {
		let isHeld = false;
		for ( const { lockRef, receive } of postLockInstances ) {
			if (
				Number( lockRef.current?.postId ) === Number( reply?.post_id )
			) {
				isHeld = true;
				receive( reply );
			}
		}

		const postLockUtils = sentPostLockUtils.get( Number( reply?.post_id ) );
		sentPostLockUtils.delete( Number( reply?.post_id ) );

		// The user left this post while the heartbeat was in flight, and the
		// server renewed the lock anyway. Hand it back.
		if ( ! isHeld && reply?.new_lock && ! isPostWanted( reply.post_id ) ) {
			sendReleaseRequest( {
				activePostLock: reply.new_lock,
				postId: reply.post_id,
				postLockUtils,
			} );
		}
	}
}

function nudgePostLockHeartbeat() {
	if ( ! hasVisibleDocument() || ownedPostLocks().length === 0 ) {
		return;
	}

	window.wp?.heartbeat?.connectNow?.();
}

function registerPostLockInstance( instance ) {
	if ( typeof window === 'undefined' ) {
		return () => {};
	}

	// The handlers stay once added: a heartbeat in flight when the last
	// instance unmounts can still return a lock that needs releasing, and
	// with nothing held they send and handle nothing.
	if ( ! hasHeartbeatHandlers ) {
		addAction( 'heartbeat.send', HEARTBEAT_NAMESPACE, sendPostLocks );
		addAction( 'heartbeat.tick', HEARTBEAT_NAMESPACE, receivePostLocks );
		hasHeartbeatHandlers = true;
	}

	postLockInstances.add( instance );
	if ( postLockInstances.size === 1 ) {
		heartbeatNudgeTimerId = window.setInterval(
			nudgePostLockHeartbeat,
			POST_LOCK_HEARTBEAT_NUDGE_MS
		);
	}

	return () => {
		postLockInstances.delete( instance );
		if ( postLockInstances.size === 0 ) {
			window.clearInterval( heartbeatNudgeTimerId );
			heartbeatNudgeTimerId = null;
		}
	};
}

function defaultPostLockUtils() {
	return globalThis?.cortextEditorSettings?.postLockUtils ?? null;
}

function errorMessage( error ) {
	return (
		error?.message ??
		__(
			"Couldn't check whether someone else is editing this document.",
			'cortext'
		)
	);
}

function lockUserFromHeartbeat( lockError ) {
	return {
		name: lockError?.name ?? __( 'Someone', 'cortext' ),
		avatar: lockError?.avatar_src_2x ?? lockError?.avatar ?? undefined,
	};
}

function sendReleaseRequest( { activePostLock, postId, postLockUtils } ) {
	if ( ! activePostLock || ! postId || ! postLockUtils?.ajaxUrl ) {
		return;
	}

	const data = new window.FormData();
	data.append( 'action', 'wp-remove-post-lock' );
	data.append( '_wpnonce', postLockUtils.unlockNonce ?? '' );
	data.append( 'post_ID', postId );
	data.append( 'active_post_lock', activePostLock );

	if ( window.navigator?.sendBeacon ) {
		window.navigator.sendBeacon( postLockUtils.ajaxUrl, data );
		return;
	}

	const xhr = new window.XMLHttpRequest();
	xhr.open( 'POST', postLockUtils.ajaxUrl, false );
	xhr.send( data );
}

// Resolves once this window has nothing on its way to the server for a
// document, so its own save isn't taken for a change made somewhere else. Null
// when there's nothing to wait for: even a resolved promise would hold the
// request back until the editor has rendered again.
function pendingSave( registry, postType, postId ) {
	const isSaving = () =>
		registry
			.select( coreDataStore )
			.isSavingEntityRecord( 'postType', postType, postId );
	if ( ! isSaving() ) {
		return null;
	}
	return new Promise( ( resolve ) => {
		const unsubscribe = registry.subscribe( () => {
			if ( ! isSaving() ) {
				unsubscribe();
				resolve();
			}
		}, coreDataStore );
	} );
}

/**
 * Takes the lock of the open document, and brings this window's copy of it up
 * to date before it can be edited. The app shows the copy it already has, which
 * can be from before a change made in another tab, by someone else or by a
 * command, and typing in it would save the old text over the new one.
 *
 * @param {Object}  args
 * @param {number}  args.postId   Document to lock.
 * @param {string}  args.postType Its post type.
 * @param {boolean} args.enabled  Whether the document can be edited here.
 * @return {Object} Lock state. While `isReadOnly`, nothing may be saved either:
 *                  the copy hasn't been checked, someone else has the lock, or
 *                  there's a newer document than the one the unsaved changes
 *                  here were made on (`hasConflict`).
 */
export default function usePostLock( {
	postId,
	postType,
	enabled = true,
} = {} ) {
	const { autosave, updatePostLock } = useDispatch( editorStore );
	const registry = useRegistry();
	const { clearEntityRecordEdits, editEntityRecord, receiveEntityRecords } =
		useDispatch( coreDataStore );
	// The newer document, while there are unsaved changes to an older copy.
	const [ newerPost, setNewerPost ] = useState( null );
	const [ isAcquiring, setIsAcquiring ] = useState( false );
	const [ isTakingOver, setIsTakingOver ] = useState( false );
	const [ error, setError ] = useState( null );
	const [ checkedPostId, setCheckedPostId ] = useState( null );
	const [ postLockUtils, setPostLockUtils ] =
		useState( defaultPostLockUtils );
	const requestIdRef = useRef( 0 );
	// The post this instance currently wants locked, or null.
	const wantedPostIdRef = useRef( null );

	const { isLocked, isTakeover, settingsPostLockUtils, user } = useSelect(
		( select ) => {
			const editor = select( editorStore );
			const editorSettings = editor.getEditorSettings?.() ?? {};
			return {
				isLocked: editor.isPostLocked?.() ?? false,
				isTakeover: editor.isPostLockTakeover?.() ?? false,
				settingsPostLockUtils: editorSettings.postLockUtils ?? null,
				user: editor.getPostLockUser?.() ?? null,
			};
		},
		[]
	);
	const postLockUtilsRef = useRef( postLockUtils );
	postLockUtilsRef.current =
		postLockUtils ?? settingsPostLockUtils ?? defaultPostLockUtils();

	const ownedLockRef = useRef( null );

	const rememberOwnedLock = useCallback(
		( lock, lockPostId, lockPostLockUtils ) => {
			if ( lock?.activePostLock && ! lock?.isLocked ) {
				ownedLockRef.current = {
					activePostLock: lock.activePostLock,
					postId: lockPostId,
					postLockUtils: lockPostLockUtils,
				};
				return;
			}

			if ( ownedLockRef.current?.postId === lockPostId ) {
				ownedLockRef.current = null;
			}
		},
		[]
	);

	const releasePostLock = useCallback( () => {
		const current = ownedLockRef.current;
		if ( ! current?.activePostLock ) {
			return;
		}

		sendReleaseRequest( current );
		ownedLockRef.current = null;
	}, [] );

	const receiveNewerPost = useCallback(
		( post ) => {
			// The blocks parsed from the old text are edits too.
			clearEntityRecordEdits( 'postType', post.type, post.id );
			receiveEntityRecords(
				'postType',
				post.type,
				[ post ],
				undefined,
				true
			);
			setNewerPost( null );
		},
		[ clearEntityRecordEdits, receiveEntityRecords ]
	);

	const readRebasedEdits = useCallback(
		( post ) => {
			const core = registry.select( coreDataStore );
			const args = [ 'postType', post.type, post.id ];
			return rebaseEdits(
				core.getEntityRecordNonTransientEdits( ...args ),
				core.getRawEntityRecord( ...args ),
				post
			);
		},
		[ registry ]
	);

	const acquireLock = useCallback(
		async ( { force = false, replacing = null } = {} ) => {
			if ( ! enabled || ! postId ) {
				return null;
			}

			const requestId = requestIdRef.current + 1;
			requestIdRef.current = requestId;
			setError( null );
			setIsAcquiring( ! force );
			setIsTakingOver( force );

			const readFingerprint = () =>
				registry
					.select( coreDataStore )
					.getRawEntityRecord( 'postType', postType, postId )
					?.cortext_fingerprint ?? '';

			try {
				let response;
				let fingerprint;
				do {
					const saving = pendingSave( registry, postType, postId );
					if ( saving ) {
						await saving;
						if ( requestId !== requestIdRef.current ) {
							return null;
						}
					}
					fingerprint = readFingerprint();
					response = await apiFetch( {
						path: `/cortext/v1/documents/${ postId }/lock`,
						method: 'POST',
						data: {
							fingerprint: replacing
								? replacing.cortext_fingerprint
								: fingerprint,
							...( force ? { force: true } : {} ),
							...( replacing ? { keep_version: true } : {} ),
						},
					} );
					// A save of this window that ended meanwhile can be newer
					// than the answer.
				} while (
					response?.post &&
					requestId === requestIdRef.current &&
					readFingerprint() !== fingerprint
				);

				const nextPostLockUtils =
					response?.postLockUtils ?? postLockUtilsRef.current;
				if ( requestId !== requestIdRef.current ) {
					// The user moved on while this lock was being taken.
					// Hand it back unless this or another instance still
					// wants the same post.
					if (
						wantedPostIdRef.current !== postId &&
						! isPostWanted( postId )
					) {
						sendReleaseRequest( {
							activePostLock: response?.postLock?.activePostLock,
							postId,
							postLockUtils: nextPostLockUtils,
						} );
					}
					return response;
				}

				if ( response?.postLockUtils ) {
					setPostLockUtils( response.postLockUtils );
				}
				setCheckedPostId( postId );
				if ( response?.post ) {
					const hasUnsavedChanges =
						Object.keys( readRebasedEdits( response.post ) )
							.length > 0;
					if ( hasUnsavedChanges ) {
						setNewerPost( response.post );
					} else {
						receiveNewerPost( response.post );
					}
				} else if ( ! replacing ) {
					setNewerPost( null );
				}
				if ( response?.postLock ) {
					updatePostLock?.( response.postLock );
					rememberOwnedLock(
						response.postLock,
						postId,
						nextPostLockUtils
					);
				}

				return response;
			} catch ( err ) {
				if ( requestId === requestIdRef.current ) {
					setError( errorMessage( err ) );
					setCheckedPostId( postId );
				}
				return null;
			} finally {
				if ( requestId === requestIdRef.current ) {
					setIsAcquiring( false );
					setIsTakingOver( false );
				}
			}
		},
		[
			enabled,
			postId,
			postType,
			readRebasedEdits,
			receiveNewerPost,
			registry,
			rememberOwnedLock,
			updatePostLock,
		]
	);

	const retry = useCallback( () => acquireLock(), [ acquireLock ] );
	const takeOver = useCallback(
		() => acquireLock( { force: true } ),
		[ acquireLock ]
	);

	// Puts the unsaved changes on top of the newer document, once History has
	// a version of it that later saves won't replace.
	const keepUnsavedChanges = useCallback( async () => {
		const response = await acquireLock( { replacing: newerPost } );
		// Failed, or changed yet again, which asks again.
		if ( ! response?.postLock || response.post ) {
			return;
		}
		const edits = readRebasedEdits( newerPost );
		receiveEntityRecords(
			'postType',
			newerPost.type,
			[ newerPost ],
			undefined,
			true
		);
		if ( edits.meta ) {
			editEntityRecord(
				'postType',
				newerPost.type,
				newerPost.id,
				{ meta: edits.meta },
				{ undoIgnore: true }
			);
		}
		setNewerPost( null );
	}, [
		acquireLock,
		editEntityRecord,
		newerPost,
		readRebasedEdits,
		receiveEntityRecords,
	] );
	const discardUnsavedChanges = useCallback(
		() => receiveNewerPost( newerPost ),
		[ newerPost, receiveNewerPost ]
	);

	useEffect( () => {
		if ( ! enabled || ! postId ) {
			setError( null );
			setIsAcquiring( false );
			setIsTakingOver( false );
			setCheckedPostId( null );
			setNewerPost( null );
			return undefined;
		}

		wantedPostIdRef.current = postId;
		acquireLock();

		return () => {
			requestIdRef.current += 1;
			wantedPostIdRef.current = null;
			setNewerPost( null );
			releasePostLock();
			updatePostLock?.( { isLocked: false } );
		};
	}, [ acquireLock, enabled, postId, releasePostLock, updatePostLock ] );

	useEffect( () => {
		if ( ! enabled || ! postId ) {
			return undefined;
		}

		function receive( reply ) {
			if ( reply.lock_error ) {
				autosave?.();
				ownedLockRef.current = null;
				updatePostLock?.( {
					isLocked: true,
					isTakeover: true,
					user: lockUserFromHeartbeat( reply.lock_error ),
				} );
				return;
			}

			if ( reply.new_lock ) {
				rememberOwnedLock(
					{
						activePostLock: reply.new_lock,
						isLocked: false,
					},
					postId,
					postLockUtilsRef.current
				);
				updatePostLock?.( {
					isLocked: false,
					activePostLock: reply.new_lock,
				} );
			}
		}

		const unregister = registerPostLockInstance( {
			lockRef: ownedLockRef,
			wantedRef: wantedPostIdRef,
			receive,
		} );
		window.addEventListener( 'beforeunload', releasePostLock );

		return () => {
			unregister();
			window.removeEventListener( 'beforeunload', releasePostLock );
		};
	}, [
		autosave,
		enabled,
		postId,
		releasePostLock,
		rememberOwnedLock,
		updatePostLock,
	] );

	const isPendingLockCheck =
		!! enabled && !! postId && checkedPostId !== postId;

	const hasConflict = !! newerPost;

	return {
		discardUnsavedChanges,
		error,
		hasConflict,
		isAcquiring,
		isFailed: !! error,
		isLocked,
		isReadOnly:
			isPendingLockCheck ||
			isAcquiring ||
			!! error ||
			hasConflict ||
			isLocked,
		isTakeover,
		isTakingOver,
		keepUnsavedChanges,
		retry,
		takeOver,
		user,
	};
}
