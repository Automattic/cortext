import { __ } from '@wordpress/i18n';
import { useDispatch } from '@wordpress/data';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';

import { afterImport, applyInvalidationPack } from '../documents/invalidation';
import { notifySidebarTreeChanged } from '../hooks/sidebarTreeInvalidation';
import { fetchImports } from './importReport';
import {
	currentImport,
	discardImport,
	percentDone,
	runMarkdownImport,
	uploadMarkdown,
} from './markdownUpload';

const messageOf = ( err ) => err?.message ?? String( err );

/**
 * An import of Markdown files, from choosing them to its result. Whatever
 * screen shows it, keep the hook above it, so leaving the screen doesn't stop
 * the import.
 *
 * `state.phase` says where it is:
 * - `loading`: asking whether an import was left open.
 * - `idle`: nothing chosen, with an `error` if the last try failed, or
 *   `isStopped` after stopping one halfway.
 * - `uploading`: files on their way, with `percent`.
 * - `unpacking`: the site is reading them.
 * - `ready`: `summary` says what's in them.
 * - `importing`: making the documents, with `percent`, and `isStopping`
 *   once told to stop.
 * - `paused`: it stopped halfway, with an `error` when something failed.
 * - `done`: `item` is the import as the recent ones list it, or null when
 *   that couldn't be loaded, `created` counts the documents made,
 *   `properties` says what became of what the files say at their top, and
 *   `isBranch` whether the documents sit inside a page made for them.
 *
 * @param {Object}   activity        Where imports show, as
 *                                   `useImportActivity` gives it.
 * @param {Function} activity.track  Adds an import.
 * @param {Function} activity.update Changes one.
 * @param {Function} onStop          Called when an import ends, so the recent
 *                                   ones load again.
 * @return {{state: Object, choose: Function, start: Function, cancel: Function, reset: Function}}
 *         Where it is and what can be done: `choose( files )` uploads them,
 *         `start( withProperties )` makes the documents or goes on with
 *         them, `cancel()` drops the files, `reset()` leaves the result.
 */
export default function useMarkdownImport( { track, update }, onStop ) {
	const [ state, setState ] = useState( { phase: 'loading' } );
	const { invalidateResolution } = useDispatch( 'core' );
	// What's running, so it can be told to stop.
	const run = useRef( null );

	useEffect( () => {
		let cancelled = false;
		currentImport()
			.then( ( open ) => {
				if ( cancelled ) {
					return;
				}
				if ( open?.status === 'importing' ) {
					setState( {
						phase: 'paused',
						id: open.id,
						title: open.progress.title,
						percent: percentDone( open.progress ),
					} );
				} else if ( open?.status === 'ready' ) {
					setState( {
						phase: 'ready',
						id: open.id,
						title: open.summary.title,
						summary: open.summary,
					} );
				} else {
					setState( { phase: 'idle' } );
				}
			} )
			// Choosing files says it again if the site can't be reached.
			.catch( () => ! cancelled && setState( { phase: 'idle' } ) );
		return () => {
			cancelled = true;
		};
	}, [] );

	const choose = useCallback( ( files ) => {
		if ( ! files.length ) {
			return;
		}
		const own = { stopped: false };
		run.current = own;
		setState( { phase: 'uploading', percent: 0 } );
		uploadMarkdown(
			files,
			( { phase, sent, total } ) => {
				if ( ! own.stopped ) {
					setState( {
						phase,
						percent: total
							? Math.round( ( 100 * sent ) / total )
							: 0,
					} );
				}
			},
			() => own.stopped
		)
			.then( ( result ) => {
				if ( result && own.stopped ) {
					discardImport( result.id ).catch( () => {} );
				} else if ( result ) {
					setState( {
						phase: 'ready',
						...result,
						// One file has no page around it, so it goes by its
						// own name.
						title:
							result.summary.title ||
							files[ 0 ].file.name.replace( /\.[^.]+$/, '' ),
					} );
				}
			} )
			.catch( ( err ) => {
				if ( ! own.stopped ) {
					setState( { phase: 'idle', error: messageOf( err ) } );
				}
			} );
	}, [] );

	const start = useCallback(
		( withProperties = true ) => {
			const { id, title, percent = 0 } = state;
			const own = { stopped: false };
			run.current = own;
			setState( { phase: 'importing', id, title, percent } );
			track( id, {
				title: title || __( 'Markdown files', 'cortext' ),
				source: 'markdown',
				kind: 'page',
				job_id: id,
				percent,
			} );

			const refreshSidebar = () => {
				applyInvalidationPack( invalidateResolution, afterImport );
				notifySidebarTreeChanged();
			};
			let isShown = false;
			let last = {};
			runMarkdownImport(
				id,
				withProperties,
				( progress ) => {
					last = progress;
					const now = percentDone( progress );
					if ( ! isShown && progress.document_id ) {
						isShown = true;
						refreshSidebar();
					}
					update( id, {
						percent: now,
						processed: progress.created,
						created: progress.created,
						updating: progress.already > 0,
					} );
					if ( ! own.stopped ) {
						setState( {
							phase: 'importing',
							id,
							title,
							percent: now,
						} );
					}
				},
				() => own.stopped
			)
				.then( async () => {
					// Stopping can arrive with the last request: then it's done.
					const isDone = last.phase === 'done';
					refreshSidebar();
					update( id, {
						status: isDone ? 'done' : 'error',
					} );
					onStop();
					if ( ! isDone ) {
						setState( { phase: 'idle', isStopped: true } );
						return;
					}
					const imports = await fetchImports().catch( () => [] );
					setState( {
						phase: 'done',
						id,
						title,
						created: last.created,
						already: last.already,
						byOthers: last.by_others,
						properties: last.properties,
						isBranch: last.title !== '',
						item:
							imports.find( ( item ) => item.id === id ) ?? null,
					} );
				} )
				.catch( ( err ) => {
					const error = messageOf( err );
					refreshSidebar();
					update( id, { status: 'error', message: error } );
					onStop();
					// Without its files there's nothing left to go on with.
					setState( ( { percent: reached } ) =>
						err?.data?.status === 404
							? { phase: 'idle', error }
							: {
									phase: 'paused',
									id,
									title,
									percent: reached,
									error,
							  }
					);
				} );
		},
		[ state, track, update, onStop, invalidateResolution ]
	);

	const cancel = useCallback( () => {
		const isRunning = [ 'uploading', 'unpacking', 'importing' ].includes(
			state.phase
		);
		if ( isRunning ) {
			// The request that's out finishes first, then it cleans up.
			run.current.stopped = true;
			setState(
				state.phase === 'importing'
					? { ...state, isStopping: true }
					: { phase: 'idle' }
			);
			return;
		}
		setState( { phase: 'idle', isStopped: state.phase === 'paused' } );
		discardImport( state.id )
			// The site forgets it on its own a day later.
			.catch( () => {} )
			.then( onStop );
	}, [ state, onStop ] );

	const reset = useCallback( () => setState( { phase: 'idle' } ), [] );

	return { state, choose, start, cancel, reset };
}
