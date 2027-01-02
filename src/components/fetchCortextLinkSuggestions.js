import apiFetch from '@wordpress/api-fetch';
import { addQueryArgs } from '@wordpress/url';
import { __ } from '@wordpress/i18n';

import { DOCUMENT_POST_TYPE } from '../collections';
import { computeDocumentUri } from '../router/useResolveEntity';
import { titleText } from '../documents/title';

// Cortext-scoped source for Gutenberg's link autocomplete.
//
// The default picker queries `wp/v2/search`, which returns all site content
// and never Cortext documents: `crtxt_document` is `public=false` and
// `exclude_from_search=true`, so it stays out of that search. This hits the
// document REST base instead, so the picker only offers Cortext documents,
// rows included. CortextLinkSuggestions installs it on the block-editor store,
// where both LinkControl and URLInput read it.
//
// Same signature as `__experimentalFetchLinkSuggestions`. We ignore `type` and
// `subtype` from `searchOptions` because the answer is always documents, and
// link to each document's permalink. `collectionsOnly` narrows the answer to
// collections whose title or singular name matches, for the `#` trait
// completer.
export async function fetchCortextLinkSuggestions(
	search,
	searchOptions = {}
) {
	const { isInitialSuggestions, page = 1, collectionsOnly } = searchOptions;
	const perPage = searchOptions.perPage ?? ( isInitialSuggestions ? 3 : 20 );

	// `crtxt_documents` is the REST base of the `crtxt_document` post type.
	// Edit context returns drafts/private docs and the plain `title.raw`.
	const records = await apiFetch( {
		path: addQueryArgs( '/wp/v2/crtxt_documents', {
			search,
			page,
			per_page: perPage,
			context: 'edit',
			status: [ 'draft', 'private', 'publish' ],
			_fields:
				'id,link,slug,title,meta,parent,cortext_row_collection,cortext_defines_trait,cortext_in_tree,cortext_linked_color',
			...( collectionsOnly ? { cortext_collections: 1 } : {} ),
		} ),
	} ).catch( () => [] ); // Fail by returning no suggestions, like core.

	return ( Array.isArray( records ) ? records : [] )
		.map( ( record ) => ( {
			id: record.id,
			url: record.link,
			path: computeDocumentUri( record ),
			icon: record.meta?.cortext_document_icon ?? '',
			cortext_defines_trait: record.cortext_defines_trait,
			cortext_in_tree: record.cortext_in_tree,
			cortext_linked_color: record.cortext_linked_color ?? null,
			// Where the document lives: its collection when it's a row, else
			// its parent page.
			parent: record.parent ?? 0,
			collectionId: record.cortext_row_collection || 0,
			title: titleText( record.title ) || __( '(untitled)', 'cortext' ),
			singular_name: record.meta?.cortext_singular_name ?? '',
			type: DOCUMENT_POST_TYPE,
			kind: 'post-type',
		} ) )
		.filter( ( suggestion ) => suggestion.id && suggestion.url );
}
