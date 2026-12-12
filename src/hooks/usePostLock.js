import apiFetch from '@wordpress/api-fetch';
import { store as coreDataStore } from '@wordpress/core-data';
import { useDispatch, useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import { addAction } from '@wordpress/hooks';
import { __ } from '@wordpress/i18n';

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

export default function usePostLock( {
	postId,
	postType,
	enabled = true,
} = {} ) {
	const { autosave, updatePostLock } = useDispatch( editorStore );
	const { clearEntityRecordEdits, receiveEntityRecords } =
		useDispatch( coreDataStore );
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

	const acquireLock = useCallback(
		async ( { force = false } = {} ) => {
			if ( ! enabled || ! postId ) {
				return null;
			}

			const requestId = requestIdRef.current + 1;
			requestIdRef.current = requestId;
			setError( null );
			setIsAcquiring( ! force );
			setIsTakingOver( force );

			try {
				const response = await apiFetch( {
					path: `/cortext/v1/documents/${ postId }/lock`,
					method: 'POST',
					data: force ? { force: true } : {},
				} );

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
				if ( force && response?.post ) {
					const entityPostType = response.post.type ?? postType;
					if ( entityPostType ) {
						clearEntityRecordEdits?.(
							'postType',
							entityPostType,
							postId
						);
						receiveEntityRecords?.(
							'postType',
							entityPostType,
							[ response.post ],
							undefined,
							true
						);
					}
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
			clearEntityRecordEdits,
			enabled,
			postId,
			postType,
			receiveEntityRecords,
			rememberOwnedLock,
			updatePostLock,
		]
	);

	const retry = useCallback( () => acquireLock(), [ acquireLock ] );
	const takeOver = useCallback(
		() => acquireLock( { force: true } ),
		[ acquireLock ]
	);

	useEffect( () => {
		if ( ! enabled || ! postId ) {
			setError( null );
			setIsAcquiring( false );
			setIsTakingOver( false );
			setCheckedPostId( null );
			return undefined;
		}

		wantedPostIdRef.current = postId;
		acquireLock();

		return () => {
			requestIdRef.current += 1;
			wantedPostIdRef.current = null;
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

	return {
		error,
		isAcquiring,
		isFailed: !! error,
		isLocked,
		isReadOnly: isPendingLockCheck || isAcquiring || !! error || isLocked,
		isTakeover,
		isTakingOver,
		retry,
		takeOver,
		user,
	};
}
