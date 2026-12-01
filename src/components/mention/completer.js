import { useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { useLayoutEffect, useState } from '@wordpress/element';
import { addFilter } from '@wordpress/hooks';
import { __ } from '@wordpress/i18n';

import { fetchCortextLinkSuggestions } from '../fetchCortextLinkSuggestions';
import {
	getMentionCompletion,
	getMentionOptionKeywords,
	getMentionOptionLabel,
} from './options';
import { searchPeople } from './people';

export const MENTION_COMPLETER_NAME = 'cortext/mention';

const DOCUMENTS_PER_PAGE = 10;
const DEBOUNCE_MS = 250;

export async function fetchMentionOptions( search ) {
	const documents = await fetchCortextLinkSuggestions( search, {
		perPage: DOCUMENTS_PER_PAGE,
	} );

	return documents.map( ( document ) => {
		const option = {
			...document,
			kind: 'document',
		};
		return {
			...option,
			key: `document-${ document.id }`,
			value: option,
			label: document.title || __( '(untitled)', 'cortext' ),
		};
	} );
}

function PersonOptionLabel( { person } ) {
	return (
		<span className="cortext-mention-option">
			{ person.avatar ? (
				<img
					className="cortext-mention-option__avatar"
					src={ person.avatar }
					alt=""
					width={ 20 }
					height={ 20 }
				/>
			) : (
				<span
					className="cortext-mention-option__avatar"
					aria-hidden="true"
				/>
			) }
			<span>{ person.name }</span>
		</span>
	);
}

export async function fetchPersonOptions( search, documentId ) {
	const people = await searchPeople( search, documentId );
	return people.map( ( person ) => {
		const option = { ...person, kind: 'person' };
		return {
			...option,
			key: `person-${ person.id }`,
			value: option,
			label: <PersonOptionLabel person={ person } />,
		};
	} );
}

function withoutAccents( value ) {
	return value.normalize( 'NFD' ).replace( /[\u0300-\u036f]/g, '' );
}

// Document search also matches body text, so keep only documents whose title
// has a word, or the whole title, starting with what was typed, like
// Gutenberg's own filter does. The full title keeps `@Project Pl` matching.
export function filterDocumentItems( filterValue, items ) {
	const search = new RegExp(
		'(?:\\b|\\s|^)' +
			withoutAccents( filterValue ).replace(
				/[.*+?^${}()|[\]\\]/g,
				'\\$&'
			),
		'i'
	);
	return items
		.filter( ( item ) =>
			[
				...getMentionOptionKeywords( item.value ),
				getMentionOptionLabel( item.value ),
			].some( ( keyword ) => search.test( withoutAccents( keyword ) ) )
		)
		.slice( 0, DOCUMENTS_PER_PAGE );
}

// Gutenberg calls `options( search )` with nothing else, but people depend on
// the document being edited. `useItems` runs inside that editor's tree, so it
// reads the canvas or the peek document from the right registry.
//
// People already match on their name only, on the server, so they skip the
// document filter. Each list shows as soon as it arrives; documents stay first.
export function useMentionItems( filterValue ) {
	const documentId = useSelect(
		( select ) => select( editorStore ).getCurrentPostId(),
		[]
	);
	const [ items, setItems ] = useState( [] );

	useLayoutEffect( () => {
		let canceled = false;
		let documents = [];
		let people = [];
		const show = () => {
			if ( ! canceled ) {
				setItems( [ ...documents, ...people ] );
			}
		};
		const timer = setTimeout( () => {
			fetchMentionOptions( filterValue ).then( ( options ) => {
				documents = filterDocumentItems( filterValue, options );
				show();
			} );
			fetchPersonOptions( filterValue, documentId ).then( ( options ) => {
				people = options;
				show();
			} );
		}, DEBOUNCE_MS );

		return () => {
			canceled = true;
			clearTimeout( timer );
		};
	}, [ filterValue, documentId ] );

	return [ items ];
}

export const mentionCompleter = {
	name: MENTION_COMPLETER_NAME,
	triggerPrefix: '@',
	useItems: useMentionItems,
	getOptionLabel: getMentionOptionLabel,
	getOptionKeywords: getMentionOptionKeywords,
	getOptionCompletion: getMentionCompletion,
};

// Cortext uses `@` for document and person mentions. Remove the other `@`
// completers (usually core user mentions), then add ours once.
export function withCortextMentionCompleter( completers ) {
	const withoutMentionPrefix = completers.filter(
		( completer ) =>
			completer?.name !== MENTION_COMPLETER_NAME &&
			completer?.triggerPrefix !== '@'
	);
	return [ mentionCompleter, ...withoutMentionPrefix ];
}

addFilter(
	'editor.Autocomplete.completers',
	'cortext/mention-completer',
	withCortextMentionCompleter
);
