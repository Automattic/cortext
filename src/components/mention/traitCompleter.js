import { store as coreStore } from '@wordpress/core-data';
import { useDispatch, useRegistry } from '@wordpress/data';
import { useEffect, useState } from '@wordpress/element';
import { addFilter } from '@wordpress/hooks';
import { __, sprintf } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

import { undoAction } from '../../documents/actions';
import { traitLabel } from '../../documents/traits';
import {
	removeDocumentTrait,
	writeDocumentTraits,
} from '../../documents/writeTraits';
import useDocumentTraits from '../../hooks/useDocumentTraits';
import { useDocumentPropertiesContext } from '../DocumentPropertiesContext';
import { fetchCortextLinkSuggestions } from '../fetchCortextLinkSuggestions';
import { getMentionCompletion, getMentionOptionLabel } from './completer';
import { revertMentionInBlock, typedTrigger } from './revertMention';

export const TRAIT_COMPLETER_NAME = 'cortext/trait';

const SEARCH_DELAY_MS = 250;
const NOTICE_ID = 'cortext-trait-added';
const NO_OPTIONS = [];

// `#2026` and `#123` are years and issue numbers, not traits.
export function isTraitSearch( search ) {
	return Boolean( search ) && ! /^\d+$/.test( search );
}

// Like a hashtag, `#` only starts a trait at the start of a word, so
// `page#section` and `C#` stay plain text.
export function allowTraitContext( before ) {
	return before === '' || /\s$/.test( before );
}

// A suggestion and its confirmation name the trait by its singular name. The
// mention left in the text links to the collection and reads its title.
function traitName( result ) {
	return traitLabel( result.singular_name, getMentionOptionLabel( result ) );
}

// Collections matching the search that the row doesn't carry yet. Every option
// knows how to apply itself, because `getOptionCompletion` runs outside React
// and can't read the editor this completer is open in.
function useTraitOptions( search ) {
	// Only rows carry traits for now: a page's first trait would turn it into
	// a row and take it out of the page tree. The properties context names the
	// row, and is empty on pages.
	const rowId = useDocumentPropertiesContext()?.rowId ?? null;
	const documentId = search ? rowId : null;
	const { collections, hasResolved } = useDocumentTraits( documentId );
	const registry = useRegistry();
	const { invalidateResolution } = useDispatch( coreStore );
	const { createErrorNotice, createSuccessNotice } =
		useDispatch( noticesStore );
	const [ options, setOptions ] = useState( NO_OPTIONS );

	const canSearch = Boolean( documentId ) && hasResolved;

	useEffect( () => {
		if ( ! canSearch ) {
			setOptions( NO_OPTIONS );
			return undefined;
		}
		let isCanceled = false;
		const timer = setTimeout( async () => {
			const results = await fetchCortextLinkSuggestions( search, {
				perPage: 10,
				collectionsOnly: true,
			} );
			if ( isCanceled ) {
				return;
			}
			const currentIds = collections.map(
				( collection ) => collection.id
			);
			// A stray Enter can pick an option, and undoing the text keeps the
			// trait, so every add says what happened and offers its own undo.
			// The undo, or a failed add, also puts back what was typed in
			// place of the link, so the text never names a trait the row
			// lacks and nothing the user wrote is lost.
			const apply = ( collection ) => {
				const typed = typedTrigger( registry );
				const putBackTyped = () =>
					revertMentionInBlock( registry, typed, collection.id );
				return writeDocumentTraits(
					documentId,
					[ ...currentIds, collection.id ],
					invalidateResolution
				).then(
					() =>
						createSuccessNotice(
							sprintf(
								/* translators: %s: name of the trait. */
								__( 'Added “%s”.', 'cortext' ),
								traitName( collection )
							),
							{
								id: NOTICE_ID,
								type: 'snackbar',
								actions: undoAction(
									{ createErrorNotice },
									() =>
										removeDocumentTrait(
											documentId,
											collection.id,
											invalidateResolution
										).then( putBackTyped ),
									NOTICE_ID
								),
							}
						),
					() => {
						putBackTyped();
						createErrorNotice(
							__( "Couldn't add the trait.", 'cortext' ),
							{ id: NOTICE_ID, type: 'snackbar' }
						);
					}
				);
			};
			setOptions(
				results
					.filter( ( result ) => ! currentIds.includes( result.id ) )
					.map( ( result ) => ( {
						key: `trait-${ result.id }`,
						value: { ...result, kind: 'document', apply },
						label: traitName( result ),
					} ) )
			);
		}, SEARCH_DELAY_MS );
		return () => {
			isCanceled = true;
			clearTimeout( timer );
		};
	}, [
		canSearch,
		collections,
		createErrorNotice,
		createSuccessNotice,
		documentId,
		invalidateResolution,
		registry,
		search,
	] );

	return canSearch ? options : NO_OPTIONS;
}

function useTraitItems( filterValue ) {
	return [
		useTraitOptions( isTraitSearch( filterValue ) ? filterValue : '' ),
	];
}

// Picking a trait applies it to the document and leaves a mention of the
// collection in the text. The mention is only a note: deleting it keeps the
// trait, which comes off with "Remove trait" in its property group.
export function getTraitCompletion( option ) {
	option?.apply?.( option );
	return getMentionCompletion( option );
}

export const traitCompleter = {
	name: TRAIT_COMPLETER_NAME,
	triggerPrefix: '#',
	useItems: useTraitItems,
	allowContext: allowTraitContext,
	getOptionCompletion: getTraitCompletion,
};

export function withCortextTraitCompleter( completers ) {
	return [
		...completers.filter(
			( completer ) => completer?.name !== TRAIT_COMPLETER_NAME
		),
		traitCompleter,
	];
}

addFilter(
	'editor.Autocomplete.completers',
	'cortext/trait-completer',
	withCortextTraitCompleter
);
