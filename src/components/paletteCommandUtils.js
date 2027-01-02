/**
 * Pieces shared by the command palette's actions: the open document, running
 * an action from the palette, copying to the clipboard, and the rows of a
 * prompt.
 */

import { Command } from 'cmdk';

import { store as coreStore } from '@wordpress/core-data';
import { useDispatch, useSelect } from '@wordpress/data';
import { useCallback, useRef } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { useParams } from '@tanstack/react-router';

import { DOCUMENT_POST_TYPE } from '../collections';
import { parseTarget } from '../router/entityRouteReducer';
import { CommandIcon } from './CortextCommandMenu';

export const CONTEXT = 'root';
export const ACTIVE_STATUSES = [ 'draft', 'private', 'publish' ];
// Prompt items are pinned by the palette filter, like search results, so
// they stay in the order they are listed.
const PROMPT_VALUE_PREFIX = 'document-prompt-';

export function useOpenDocumentId() {
	const params = useParams( { strict: false } );
	const target = parseTarget( params._splat ?? '' );
	return target.kind === 'document' ? target.id : null;
}

// A document and what the user can do with it, or nothing until it loads.
export function useDocumentAccess( id ) {
	return useSelect(
		( select ) => {
			if ( ! id ) {
				return {};
			}
			const core = select( coreStore );
			const record = core.getEntityRecord(
				'postType',
				DOCUMENT_POST_TYPE,
				id
			);
			// The document brings its permissions with it. Asking before it
			// loads would send another request.
			if ( ! record ) {
				return {};
			}
			const ref = { kind: 'postType', name: DOCUMENT_POST_TYPE, id };
			return {
				record,
				canUpdate: core.canUser( 'update', ref ),
				canDelete: core.canUser( 'delete', ref ),
			};
		},
		[ id ]
	);
}

export function useOpenDocument() {
	return useDocumentAccess( useOpenDocumentId() );
}

// Closes the palette first, so the canvas is back by the time the action's
// snackbar reports the result. An action that takes the cursor itself
// says so with `takesFocus`.
export function useRunFromPalette( focusCanvas ) {
	const { createErrorNotice } = useDispatch( 'core/notices' );

	return useCallback(
		async ( close, action, { takesFocus = false } = {} ) => {
			close();
			if ( ! takesFocus ) {
				focusCanvas();
			}
			try {
				await action();
			} catch ( error ) {
				createErrorNotice(
					error?.message ??
						__( "Couldn't finish the action.", 'cortext' ),
					{ id: 'cortext-palette-action-error', type: 'snackbar' }
				);
			}
		},
		[ createErrorNotice, focusCanvas ]
	);
}

// Copies text and confirms it in a snackbar. Throws when the browser
// refuses, so the palette reports it like any failed action.
export function useCopyToClipboard() {
	const { createSuccessNotice } = useDispatch( 'core/notices' );

	return useCallback(
		async ( text, success ) => {
			try {
				await window.navigator.clipboard.writeText( text );
			} catch {
				throw new Error( __( "Couldn't copy the link.", 'cortext' ) );
			}
			createSuccessNotice( success, {
				id: 'cortext-link-copied',
				type: 'snackbar',
			} );
		},
		[ createSuccessNotice ]
	);
}

// Keeps the last results while the next search loads, so a prompt's list
// (and the highlighted item Enter picks) doesn't empty between keystrokes.
export function useLastResults( results ) {
	const last = useRef( null );
	if ( results ) {
		last.current = results;
	}
	return results ?? last.current;
}

export function PromptItem( { value, icon, label, onSelect } ) {
	return (
		<Command.Item value={ promptValue( value ) } onSelect={ onSelect }>
			<div className="commands-command-menu__item has-icon">
				<CommandIcon icon={ icon } />
				<div className="commands-command-menu__item-main">
					<span className="commands-command-menu__item-label">
						{ label }
					</span>
				</div>
			</div>
		</Command.Item>
	);
}

export function promptValue( value ) {
	return `${ PROMPT_VALUE_PREFIX }${ value }`;
}
