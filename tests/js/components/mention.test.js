// The real package pulls in ESM-only code Jest can't parse; only the store
// key is read here.
// The editor store's revision selectors are private; the plain store mocks
// below have none.
jest.mock( '../../../src/lock-unlock', () => ( {
	unlock: ( value ) => value,
} ) );
jest.mock( '@wordpress/editor', () => ( { store: 'core/editor' } ) );
const mockCountFeature = jest.fn();
jest.mock( '../../../src/usageStats', () => ( {
	countFeature: ( ...args ) => mockCountFeature( ...args ),
} ) );
jest.mock( '../../../src/utils/rowPropertyFields', () => ( {
	selectRowPropertyFields: jest.fn( () => null ),
	selectRowPropertyState: jest.fn( () => null ),
} ) );
jest.mock( '@wordpress/hooks', () => ( {
	addFilter: jest.fn(),
	applyFilters: jest.fn( ( _hookName, value ) => value ),
} ) );

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

jest.mock( '../../../src/components/fetchCortextLinkSuggestions', () => ( {
	fetchCortextLinkSuggestions: jest.fn(),
} ) );

// A stand-in editor store, so the completer can read the edited document
// without loading the whole editor package.
jest.mock( '@wordpress/editor', () => {
	const { createReduxStore, register } =
		jest.requireActual( '@wordpress/data' );
	const store = createReduxStore( 'core/editor', {
		reducer: ( state = 0, action ) =>
			action.type === 'SET_POST_ID' ? action.id : state,
		actions: { setPostId: ( id ) => ( { type: 'SET_POST_ID', id } ) },
		selectors: {
			getCurrentPostId: ( state ) => state,
			getCurrentPostType: () => 'crtxt_document',
		},
	} );
	register( store );
	return { store };
} );

import apiFetch from '@wordpress/api-fetch';
import { dispatch } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { fetchCortextLinkSuggestions } from '../../../src/components/fetchCortextLinkSuggestions';
import { renderToString } from '@wordpress/element';
import { act, renderHook, waitFor } from '@testing-library/react';
import { RichTextData } from '@wordpress/rich-text';
import {
	fetchMentionOptions,
	fetchPersonOptions,
	filterDocumentItems,
	matchesWordStart,
	mentionCompleter,
	useMentionItems,
	withCortextMentionCompleter,
} from '../../../src/components/mention/completer';
import {
	getMentionCompletion,
	getMentionHtml,
	getMentionOptionKeywords,
	getMentionOptionLabel,
} from '../../../src/components/mention/options';
import {
	collectPersonIdsFromHTML,
	retainPersonAvatarStyles,
	rewritePersonSnapshots,
} from '../../../src/components/mention/people';
import {
	getPerson,
	loadPeople,
} from '../../../src/components/mention/peopleDirectory';
import { store as blockEditorStore } from '@wordpress/block-editor';

// Register both formats, as the editor does, so rich text stores mentions and
// property references as non-editable replacements.
import '../../../src/components/mention/format';
import '../../../src/components/mention/propertyFormat';

import {
	collectMentionIdsFromHTML,
	collectEditorMentionIds,
	collectPropertyKeysFromHTML,
	retainMentionIconHydratorsForEditorDocument,
	rewriteBlockMentions,
	rewriteMentionSnapshots,
	rewritePropertySnapshots,
	selectPropertySnapshots,
	withPropertySnapshots,
} from '../../../src/components/mention/CortextMentions';
import { selectRowPropertyState } from '../../../src/utils/rowPropertyFields';
import {
	hydrateMentionIcons,
	hydrateMentionWpIconMasks,
	mentionEmojiFromIcon,
	mentionIconForRecord,
	mentionIconSnapshotAttributes,
	mentionWpIconMask,
	updateMentionSelectionState,
} from '../../../src/components/mention/icon';

describe( 'mention completer', () => {
	beforeEach( () => {
		fetchCortextLinkSuggestions.mockReset();
		apiFetch.mockReset();
		apiFetch.mockResolvedValue( {} );
	} );

	it( 'maps Cortext link suggestions to document mention options', async () => {
		fetchCortextLinkSuggestions.mockResolvedValueOnce( [
			{ id: 7, title: 'Roadmap', url: '/roadmap-7' },
		] );

		const options = await fetchMentionOptions( 'road' );

		expect( fetchCortextLinkSuggestions ).toHaveBeenCalledWith( 'road', {
			perPage: 10,
		} );
		expect( options[ 0 ] ).toEqual(
			expect.objectContaining( {
				kind: 'document',
				key: 'document-7',
				label: 'Roadmap',
				value: expect.objectContaining( {
					id: 7,
					kind: 'document',
				} ),
			} )
		);
	} );

	it( 'does not fetch media while mapping mention options', async () => {
		fetchCortextLinkSuggestions.mockResolvedValueOnce( [
			{
				icon: '{"type":"image","id":42}',
				id: 7,
				title: 'Roadmap',
				url: '/roadmap-7',
			},
		] );

		const options = await fetchMentionOptions( 'road' );

		expect( apiFetch ).not.toHaveBeenCalled();
		expect( options[ 0 ].iconImageUrl ).toBeUndefined();
	} );

	it( 'builds the same anchor as HTML for an untitled document', () => {
		const document = { id: 12, title: '', url: '/?p=12' };

		expect( getMentionHtml( document ) ).toBe(
			renderToString(
				getMentionCompletion( { ...document, kind: 'document' } )
			)
		);
		expect( getMentionHtml( document ) ).toContain(
			'data-crtxt-mention="12"'
		);
		expect( getMentionHtml( document ) ).toContain( '>(untitled)</a>' );
	} );

	it( 'saves a plain mention anchor for document completions', () => {
		const html = renderToString(
			getMentionCompletion( {
				kind: 'document',
				icon: '{"type":"emoji","value":"B"}',
				id: 9,
				path: 'brief-9',
				title: 'Brief',
				url: '/brief-9',
			} )
		);

		expect( html ).not.toContain( '&lt;a' );
		expect( html ).toContain( 'class="cortext-mention"' );
		expect( html ).toContain( 'data-crtxt-mention="9"' );
		expect( html ).toContain( 'href="/brief-9"' );
		expect( html ).not.toContain( 'data-crtxt-path' );
		expect( html ).not.toContain( 'data-crtxt-icon' );
		expect( html ).toContain( '>Brief</a>' );
		// A trailing space keeps the caret typeable right after the mention.
		expect( html ).toMatch( /<\/a>\s$/ );
		expect( html ).not.toContain( 'cortext-mention__label' );
	} );

	it( 'leaves icon snapshots out of saved completions', () => {
		const html = renderToString(
			getMentionCompletion( {
				kind: 'document',
				icon: '{"type":"wp","name":"chartBar","color":"purple"}',
				id: 9,
				path: 'brief-9',
				title: 'Brief',
				url: '/brief-9',
			} )
		);

		expect( html ).not.toContain( 'data-crtxt-icon-wp' );
		expect( html ).not.toContain( 'data-crtxt-icon-color' );
		expect( html ).not.toContain( '--cortext-mention-icon-color' );
		expect( html ).not.toContain( '--cortext-mention-icon-mask' );
		expect( html ).not.toContain( 'data:image/svg+xml' );
	} );

	it( 'provides labels and keywords for document options', () => {
		const option = {
			kind: 'document',
			title: 'Project Brief',
		};

		expect( getMentionOptionLabel( option ) ).toBe( 'Project Brief' );
		expect( getMentionOptionKeywords( option ) ).toEqual( [
			'Project',
			'Brief',
		] );
	} );

	it( 'labels untitled document options', () => {
		expect( getMentionOptionLabel( { kind: 'document' } ) ).toBe(
			'(untitled)'
		);
	} );

	it( 'saves a property reference with the value as its text', () => {
		const html = renderToString(
			getMentionCompletion( {
				kind: 'property',
				key: '12',
				html: 'Ada Lovelace',
				empty: false,
			} )
		);

		expect( html ).toContain( 'class="cortext-property"' );
		expect( html ).toContain( 'data-crtxt-property="12"' );
		expect( html ).not.toContain( 'data-crtxt-empty' );
		expect( html ).toContain( '>Ada Lovelace</span>' );
		expect( html ).toMatch( /<\/span>\s$/ );
	} );

	it( 'saves the property name and an empty flag for an empty property', () => {
		const html = renderToString(
			getMentionCompletion( {
				kind: 'property',
				key: 'created_by',
				html: 'Created by',
				empty: true,
			} )
		);

		expect( html ).toContain( 'data-crtxt-property="created_by"' );
		expect( html ).toContain( 'data-crtxt-empty="true"' );
		expect( html ).toContain( '>Created by</span>' );
	} );

	it( 'matches property searches at the start of any word', () => {
		expect( matchesWordStart( 'Created by', '' ) ).toBe( true );
		expect( matchesWordStart( 'Created by', 'by' ) ).toBe( true );
		expect( matchesWordStart( 'Año de edición', 'edicion' ) ).toBe( true );
		expect( matchesWordStart( 'Author', 'thor' ) ).toBe( false );
		expect( matchesWordStart( 'Brief (Draft)', 'dra' ) ).toBe( true );
		expect( matchesWordStart( 'C++ notes', 'c++' ) ).toBe( true );
	} );

	it( 'counts a property in text apart from a mention', () => {
		mentionCompleter.getOptionCompletion( {
			kind: 'property',
			key: 'title',
			label: 'Title',
		} );
		mentionCompleter.getOptionCompletion( {
			kind: 'document',
			id: 7,
			title: 'Notes',
		} );

		expect( mockCountFeature.mock.calls ).toEqual( [
			[ 'property-in-text' ],
			[ 'mention' ],
		] );
	} );

	it( 'reads its items itself, properties first', () => {
		expect( mentionCompleter.useItems ).toEqual( expect.any( Function ) );
		expect( mentionCompleter.options ).toBeUndefined();
	} );

	it( 'replaces the default user @ completer with Cortext mentions', () => {
		const blockCompleter = { name: 'blocks', triggerPrefix: '/' };
		const userCompleter = { name: 'users', triggerPrefix: '@' };
		const linkCompleter = { name: 'links', triggerPrefix: '[[' };

		expect(
			withCortextMentionCompleter( [
				linkCompleter,
				userCompleter,
				blockCompleter,
			] )
		).toEqual( [ mentionCompleter, linkCompleter, blockCompleter ] );
	} );
} );

describe( 'person mentions', () => {
	beforeEach( () => {
		fetchCortextLinkSuggestions.mockReset();
		fetchCortextLinkSuggestions.mockResolvedValue( [] );
		apiFetch.mockReset();
		dispatch( editorStore ).setPostId( 0 );
	} );

	it( 'searches people who can read the document being edited', async () => {
		apiFetch.mockResolvedValueOnce( [
			{ id: 501, name: 'Jane Doe', avatar: 'https://example.test/j' },
		] );

		const options = await fetchPersonOptions( 'ja', 42 );

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/people?search=ja&document=42&per_page=5',
		} );
		expect( options[ 0 ] ).toEqual(
			expect.objectContaining( {
				key: 'person-501',
				value: expect.objectContaining( {
					id: 501,
					kind: 'person',
					name: 'Jane Doe',
				} ),
			} )
		);
	} );

	it( 'offers no people outside a document', async () => {
		expect( await fetchPersonOptions( 'ja', 0 ) ).toEqual( [] );
		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it( 'lists documents first, then the people the server found', async () => {
		dispatch( editorStore ).setPostId( 42 );
		fetchCortextLinkSuggestions.mockResolvedValue( [
			{ id: 7, title: 'Jam session', url: '/jam-7' },
			// Matched on body text only, so it is filtered out.
			{ id: 8, title: 'Weekly notes', url: '/weekly-8' },
		] );
		// The server matches anywhere in the name; the client keeps them all.
		apiFetch.mockResolvedValue( [
			{ id: 511, name: 'Emma Stone', avatar: '' },
			{ id: 512, name: 'Jane Doe', avatar: '' },
		] );

		const { result } = renderHook( () => useMentionItems( 'ja' ) );

		await waitFor( () => expect( result.current[ 0 ] ).toHaveLength( 3 ) );
		expect( result.current[ 0 ].map( ( item ) => item.key ) ).toEqual( [
			'document-7',
			'person-511',
			'person-512',
		] );
	} );

	it( 'shows documents and people together', async () => {
		dispatch( editorStore ).setPostId( 42 );
		fetchCortextLinkSuggestions.mockResolvedValue( [
			{ id: 7, title: 'Jam session', url: '/jam-7' },
		] );
		let resolvePeople;
		apiFetch.mockReturnValue(
			new Promise( ( resolve ) => ( resolvePeople = resolve ) )
		);

		const { result } = renderHook( () => useMentionItems( 'ja' ) );
		const keys = () => result.current[ 0 ].map( ( item ) => item.key );

		// Documents are in after the pause in typing, but they wait for
		// people, so the menu changes once.
		await act( async () => {
			await new Promise( ( resolve ) => setTimeout( resolve, 400 ) );
		} );
		expect( fetchCortextLinkSuggestions ).toHaveBeenCalled();
		expect( keys() ).toEqual( [] );

		await act( async () => {
			resolvePeople( [ { id: 5, name: 'Jamie', avatar: '' } ] );
		} );
		await waitFor( () =>
			expect( keys() ).toEqual( [ 'document-7', 'person-5' ] )
		);
	} );

	it( 'keeps matching documents when the search has several words', () => {
		const items = [
			{
				key: 'document-1',
				value: { kind: 'document', title: 'Project Plan' },
			},
			{
				key: 'document-2',
				value: { kind: 'document', title: 'Project Notes' },
			},
		];

		expect(
			filterDocumentItems( 'Project Pl', items ).map(
				( item ) => item.key
			)
		).toEqual( [ 'document-1' ] );
	} );

	it( 'matches document titles regardless of accents', () => {
		const items = [
			{
				key: 'document-1',
				value: { kind: 'document', title: 'Reunión' },
			},
			{ key: 'document-2', value: { kind: 'document', title: 'Notas' } },
		];

		expect(
			filterDocumentItems( 'reunion', items ).map( ( item ) => item.key )
		).toEqual( [ 'document-1' ] );
	} );

	it( 'saves a span with the user id and the name only', () => {
		const html = renderToString(
			getMentionCompletion( {
				kind: 'person',
				id: 501,
				name: 'Jane Doe',
				avatar: 'https://example.test/j',
			} )
		);

		expect( html ).toMatch(
			/^<span class="cortext-person-mention" data-crtxt-user="501">Jane Doe<\/span>\s$/
		);
		expect( html ).not.toContain( 'example.test' );
	} );

	it( 'collects distinct person ids and ignores document mentions', () => {
		expect(
			collectPersonIdsFromHTML(
				'<span data-crtxt-user="3">A</span><span data-crtxt-user="3">A</span><a data-crtxt-mention="9">B</a><span data-crtxt-user="4">C</span>'
			)
		).toEqual( [ 3, 4 ] );
		expect(
			collectMentionIdsFromHTML( '<span data-crtxt-user="3">A</span>' )
		).toEqual( [] );
	} );

	it( 'rewrites renamed people and leaves unknown ones alone', () => {
		const people = { 3: { name: 'New Name' } };
		const lookup = ( id ) => people[ id ];
		const html =
			'<span class="cortext-person-mention" data-crtxt-user="3">Old Name</span> and <span class="cortext-person-mention" data-crtxt-user="4">Kept</span>';

		const result = rewritePersonSnapshots( html, lookup );

		expect( result.changed ).toBe( true );
		expect( result.html ).toContain( '>New Name</span>' );
		expect( result.html ).toContain( '>Kept</span>' );
		expect( rewritePersonSnapshots( result.html, lookup ).changed ).toBe(
			false
		);
	} );

	it( 'keeps a mention of someone who is not here as it is', () => {
		const missing =
			'<span class="cortext-person-mention" data-crtxt-user="missing-bob">Bob</span>';
		const html = `${ missing } and <span class="cortext-person-mention" data-crtxt-user="7">Old</span>`;

		expect( collectPersonIdsFromHTML( html ) ).toEqual( [ 7 ] );
		const result = rewritePersonSnapshots( html, ( id ) =>
			Number( id ) === 7 ? { name: 'New' } : getPerson( id )
		);
		expect( result.html ).toContain( 'data-crtxt-user="missing-bob"' );
		expect( result.html ).toContain( '>Bob</span>' );
		expect( result.html ).toContain( '>New</span>' );
	} );

	it( 'shows avatars from a stylesheet, never on the mention', async () => {
		apiFetch.mockResolvedValueOnce( [
			{
				id: 601,
				name: 'Avatar Person',
				avatar: 'https://example.test/a',
			},
		] );
		const release = retainPersonAvatarStyles( document );

		await loadPeople( [ 601 ] );

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/people?include%5B0%5D=601',
		} );
		expect( getPerson( 601 )?.name ).toBe( 'Avatar Person' );
		const style = document.head.querySelector(
			'style[data-cortext-person-avatars]'
		);
		expect( style.textContent ).toContain(
			'.cortext-person-mention[data-crtxt-user="601"]{--cortext-mention-avatar:url("https://example.test/a")}'
		);

		release();
		expect(
			document.head.querySelector( 'style[data-cortext-person-avatars]' )
		).toBeNull();
	} );

	it( 'looks people up in batches the endpoint accepts', async () => {
		const ids = Array.from( { length: 150 }, ( _, i ) => 1000 + i );
		apiFetch.mockImplementation( ( { path } ) => {
			const include = [
				...new URLSearchParams( path.split( '?' )[ 1 ] ).entries(),
			]
				.filter( ( [ key ] ) => key.startsWith( 'include[' ) )
				.map( ( [ , id ] ) => Number( id ) );
			return Promise.resolve(
				include.map( ( id ) => ( {
					id,
					name: `P${ id }`,
					avatar: '',
				} ) )
			);
		} );

		await loadPeople( ids );

		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
		expect( getPerson( 1000 )?.name ).toBe( 'P1000' );
		expect( getPerson( 1149 )?.name ).toBe( 'P1149' );
	} );

	it( 'does not refetch people it already knows', async () => {
		apiFetch.mockResolvedValueOnce( [
			{ id: 602, name: 'Known', avatar: '' },
		] );

		await loadPeople( [ 602 ] );
		await loadPeople( [ 602 ] );

		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
	} );
} );

describe( 'mention icons', () => {
	beforeEach( () => {
		apiFetch.mockReset();
		apiFetch.mockResolvedValue( {} );
	} );

	it( 'extracts emoji icons from document icon metadata', () => {
		expect( mentionEmojiFromIcon( '{"type":"emoji","value":"B"}' ) ).toBe(
			'B'
		);
		expect( mentionEmojiFromIcon( '{"type":"wp","name":"bell"}' ) ).toBe(
			''
		);
		expect( mentionEmojiFromIcon( '{' ) ).toBe( '' );
	} );

	it( "prefers the record's icon before fallback icons", () => {
		expect(
			mentionIconForRecord( {
				meta: {
					cortext_document_icon: '{"type":"emoji","value":"A"}',
				},
				cortext_defines_trait: true,
			} )
		).toBe( '{"type":"emoji","value":"A"}' );
		expect( mentionIconForRecord( { cortext_defines_trait: true } ) ).toBe(
			'{"type":"wp","name":"collection"}'
		);
		expect( mentionIconForRecord( { cortext_in_tree: false } ) ).toBe(
			'{"type":"wp","name":"listItem"}'
		);
		expect(
			mentionIconForRecord( {
				crtxt_trait: [ 5 ],
				cortext_in_tree: true,
			} )
		).toBe( '' );
		expect( mentionIconForRecord( {} ) ).toBe( '' );
	} );

	it( 'masks an svg icon from its checked paths, in its color', () => {
		const { attributes, style } = mentionIconSnapshotAttributes(
			JSON.stringify( {
				type: 'svg',
				viewBox: '0 0 20 20',
				paths: [ { d: 'M1 1h2v2z', fill: '#337ea9' } ],
				color: 'blue',
			} )
		);

		expect( attributes ).toEqual( {} );
		expect( style ).toEqual( {
			'--cortext-mention-icon-mask': `url("data:image/svg+xml,${ encodeURIComponent(
				'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="M1 1h2v2z"/></svg>'
			) }")`,
			'--cortext-mention-icon-color': '#3b82f6',
		} );
		expect(
			mentionIconSnapshotAttributes(
				JSON.stringify( {
					type: 'svg',
					viewBox: '0 0 20 20',
					paths: [ { d: '"/><script>alert(1)</script>' } ],
				} )
			)
		).toEqual( { attributes: {}, style: {} } );
	} );

	it( 'builds wp icon masks without currentColor in the data URI', () => {
		const mask = decodeURIComponent( mentionWpIconMask( 'collection' ) );

		expect( mask ).toContain( 'black' );
		expect( mask ).not.toContain( 'currentColor' );
	} );

	it( 'hydrates wp mention masks in the current document', () => {
		const anchor = document.createElement( 'a' );
		anchor.className = 'cortext-mention';
		anchor.setAttribute( 'data-crtxt-icon-wp', 'chartBar' );
		document.body.appendChild( anchor );

		hydrateMentionWpIconMasks( document );

		expect(
			anchor.style.getPropertyValue( '--cortext-mention-icon-mask' )
		).toContain( 'data:image/svg+xml' );
		anchor.remove();
	} );

	it( 'loads mention icons from the target record', async () => {
		apiFetch.mockResolvedValue( {
			id: 33,
			meta: {
				cortext_document_icon:
					'{"type":"wp","name":"chartBar","color":"purple"}',
			},
		} );
		const anchor = document.createElement( 'a' );
		anchor.className = 'cortext-mention';
		anchor.setAttribute( 'data-crtxt-mention', '33' );
		document.body.appendChild( anchor );

		await hydrateMentionIcons( document );

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/wp/v2/crtxt_documents/33?context=edit&_fields=id,meta,cortext_defines_trait,cortext_in_tree,cortext_linked_color',
		} );
		expect( anchor.getAttribute( 'data-crtxt-icon-wp' ) ).toBe(
			'chartBar'
		);
		expect( anchor.getAttribute( 'data-crtxt-icon-color' ) ).toBe(
			'purple'
		);
		expect(
			anchor.style.getPropertyValue( '--cortext-mention-icon-color' )
		).toBe( '#a855f7' );
		expect(
			anchor.style.getPropertyValue( '--cortext-mention-icon-mask' )
		).toContain( 'data:image/svg+xml' );
		expect( anchor.getAttribute( 'data-crtxt-icon-hydrated-for' ) ).toBe(
			'33'
		);
		anchor.remove();
	} );

	it( 'tints a mention with the color of its collection', async () => {
		apiFetch.mockResolvedValue( {
			id: 34,
			cortext_in_tree: false,
			cortext_linked_color: 3,
		} );
		const row = document.createElement( 'a' );
		row.className = 'cortext-mention';
		row.setAttribute( 'data-crtxt-mention', '34' );
		document.body.appendChild( row );

		await hydrateMentionIcons( document );

		expect( row.getAttribute( 'data-crtxt-collection-color' ) ).toBe( '3' );
		row.remove();
	} );

	it( 'leaves a mention of a page in no collection untinted', async () => {
		apiFetch.mockResolvedValue( { id: 35, cortext_linked_color: null } );
		const page = document.createElement( 'a' );
		page.className = 'cortext-mention';
		page.setAttribute( 'data-crtxt-mention', '35' );
		document.body.appendChild( page );

		await hydrateMentionIcons( document );

		expect( page.hasAttribute( 'data-crtxt-collection-color' ) ).toBe(
			false
		);
		page.remove();
	} );

	it( 'restores a wp icon after the editor resets its visual snapshot', async () => {
		apiFetch.mockResolvedValue( {
			id: 390,
			meta: {
				cortext_document_icon:
					'{"type":"wp","name":"chartBar","color":"purple"}',
			},
		} );
		const anchor = document.createElement( 'a' );
		anchor.className = 'cortext-mention';
		anchor.setAttribute( 'data-crtxt-mention', '390' );
		document.body.appendChild( anchor );

		const release = retainMentionIconHydratorsForEditorDocument( document );

		await waitFor( () => {
			expect( anchor.getAttribute( 'data-crtxt-icon-wp' ) ).toBe(
				'chartBar'
			);
		} );
		expect( anchor.getAttribute( 'data-crtxt-icon-hydrated-for' ) ).toBe(
			'390'
		);
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );

		// Losing only the mask is enough for the generic document icon to show.
		anchor.style.removeProperty( '--cortext-mention-icon-mask' );

		await waitFor( () => {
			expect(
				anchor.style.getPropertyValue( '--cortext-mention-icon-mask' )
			).toContain( 'data:image/svg+xml' );
		} );

		anchor.removeAttribute( 'data-crtxt-icon-wp' );
		anchor.removeAttribute( 'data-crtxt-icon-color' );
		anchor.style.removeProperty( '--cortext-mention-icon-color' );
		anchor.style.removeProperty( '--cortext-mention-icon-mask' );

		// Gutenberg can leave the hydration marker behind when it rebuilds the
		// mention around a new caret position.
		expect( anchor.getAttribute( 'data-crtxt-icon-hydrated-for' ) ).toBe(
			'390'
		);

		await waitFor( () => {
			expect( anchor.getAttribute( 'data-crtxt-icon-wp' ) ).toBe(
				'chartBar'
			);
			expect( anchor.getAttribute( 'data-crtxt-icon-color' ) ).toBe(
				'purple'
			);
			expect(
				anchor.style.getPropertyValue( '--cortext-mention-icon-mask' )
			).toContain( 'data:image/svg+xml' );
		} );
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );

		release();
		anchor.remove();
	} );

	it( 'restores an emoji icon from the cached target snapshot', async () => {
		apiFetch.mockResolvedValue( {
			id: 391,
			meta: {
				cortext_document_icon: '{"type":"emoji","value":"📚"}',
			},
		} );
		const anchor = document.createElement( 'a' );
		anchor.className = 'cortext-mention';
		anchor.setAttribute( 'data-crtxt-mention', '391' );
		document.body.appendChild( anchor );

		await hydrateMentionIcons( document );
		expect( anchor.getAttribute( 'data-crtxt-icon-emoji' ) ).toBe( '📚' );

		anchor.removeAttribute( 'data-crtxt-icon-emoji' );
		await hydrateMentionIcons( document );

		expect( anchor.getAttribute( 'data-crtxt-icon-emoji' ) ).toBe( '📚' );
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
		anchor.remove();
	} );

	it( 'restores an image icon from the cached target snapshot', async () => {
		apiFetch.mockImplementation( ( { path } ) => {
			if ( path.startsWith( '/wp/v2/media/72' ) ) {
				return Promise.resolve( {
					id: 72,
					media_details: {
						sizes: {
							thumbnail: {
								source_url: '/media/books-thumbnail.jpg',
							},
						},
					},
				} );
			}
			return Promise.resolve( {
				id: 392,
				meta: {
					cortext_document_icon: '{"type":"image","id":72}',
				},
			} );
		} );
		const anchor = document.createElement( 'a' );
		anchor.className = 'cortext-mention';
		anchor.setAttribute( 'data-crtxt-mention', '392' );
		document.body.appendChild( anchor );

		await hydrateMentionIcons( document );
		expect( anchor.getAttribute( 'data-crtxt-icon-image' ) ).toBe( 'true' );
		expect(
			anchor.style.getPropertyValue( '--cortext-mention-icon-image' )
		).toContain( '/media/books-thumbnail.jpg' );

		anchor.removeAttribute( 'data-crtxt-icon-image' );
		anchor.style.removeProperty( '--cortext-mention-icon-image' );
		await hydrateMentionIcons( document );

		expect( anchor.getAttribute( 'data-crtxt-icon-image' ) ).toBe( 'true' );
		expect(
			anchor.style.getPropertyValue( '--cortext-mention-icon-image' )
		).toContain( '/media/books-thumbnail.jpg' );
		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
		anchor.remove();
	} );

	it( 'keeps the generic fallback for targets without an icon', async () => {
		apiFetch.mockResolvedValue( { id: 393 } );
		const anchor = document.createElement( 'a' );
		anchor.className = 'cortext-mention';
		anchor.setAttribute( 'data-crtxt-mention', '393' );
		document.body.appendChild( anchor );

		await hydrateMentionIcons( document );
		await hydrateMentionIcons( document );

		expect( anchor ).not.toHaveAttribute( 'data-crtxt-icon-emoji' );
		expect( anchor ).not.toHaveAttribute( 'data-crtxt-icon-image' );
		expect( anchor ).not.toHaveAttribute( 'data-crtxt-icon-wp' );
		expect( anchor.getAttribute( 'style' ) ).toBeNull();
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
		anchor.remove();
	} );

	it( 'updates mentions inside the editor iframe from the mounted controller', async () => {
		apiFetch.mockResolvedValue( {
			id: 289,
			meta: {
				cortext_document_icon:
					'{"type":"wp","name":"chartBar","color":"purple"}',
			},
		} );
		const iframe = document.createElement( 'iframe' );
		document.body.appendChild( iframe );
		const iframeDocument = iframe.contentDocument;
		const anchor = iframeDocument.createElement( 'a' );
		anchor.className = 'cortext-mention';
		anchor.setAttribute( 'data-crtxt-mention', '289' );
		anchor.textContent = 'Rollup examples';
		iframeDocument.body.appendChild( anchor );

		const release = retainMentionIconHydratorsForEditorDocument( document );

		await waitFor( () => {
			expect( anchor.getAttribute( 'data-crtxt-icon-wp' ) ).toBe(
				'chartBar'
			);
		} );

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/wp/v2/crtxt_documents/289?context=edit&_fields=id,meta,cortext_defines_trait,cortext_in_tree,cortext_linked_color',
		} );
		expect( anchor.getAttribute( 'data-crtxt-icon-color' ) ).toBe(
			'purple'
		);

		release();
		iframe.remove();
	} );

	it( 'marks mentioned tokens that intersect the current text selection', () => {
		const paragraph = document.createElement( 'p' );
		const before = document.createTextNode( 'hola ' );
		const anchor = document.createElement( 'a' );
		const after = document.createTextNode( ' después' );
		anchor.className = 'cortext-mention';
		anchor.setAttribute( 'data-crtxt-mention', '289' );
		anchor.textContent = 'Rollup examples';
		paragraph.append( before, anchor, after );
		document.body.appendChild( paragraph );

		const range = document.createRange();
		range.setStart( before, 1 );
		range.setEnd( after, 4 );
		const selection = document.getSelection();
		selection.removeAllRanges();
		selection.addRange( range );

		updateMentionSelectionState( document );

		expect( anchor ).toHaveClass( 'is-cortext-mention-selected' );

		selection.removeAllRanges();
		updateMentionSelectionState( document );
		expect( anchor ).not.toHaveClass( 'is-cortext-mention-selected' );
		paragraph.remove();
	} );
} );

describe( 'mentions in block attributes', () => {
	const documentMention =
		'<a class="cortext-mention" data-crtxt-mention="9" href="/old-9">Old title</a>';
	const personMention =
		'<span class="cortext-person-mention" data-crtxt-user="3">Old Name</span>';
	const paragraph = {
		clientId: 'p',
		attributes: {
			content: RichTextData.fromHTMLString( `See ${ documentMention }` ),
		},
	};
	const table = {
		clientId: 't',
		attributes: {
			body: [
				{
					cells: [
						{
							tag: 'td',
							content: RichTextData.fromHTMLString(
								`Ask ${ personMention }`
							),
						},
					],
				},
			],
		},
	};

	it( 'finds mentions in rich text values and in table cells', () => {
		expect( collectEditorMentionIds( [ paragraph, table ] ) ).toEqual( {
			documents: [ 9 ],
			people: [ 3 ],
			properties: [],
		} );
	} );

	it( 'refreshes a renamed document inside a paragraph', () => {
		const targets = new Map( [
			[ 9, { title: 'New title', href: '/new-title-9' } ],
		] );

		const updates = rewriteBlockMentions(
			[ paragraph, table ],
			'documents',
			( html ) => rewriteMentionSnapshots( html, targets )
		);

		expect( updates ).toHaveLength( 1 );
		expect( updates[ 0 ].clientId ).toBe( 'p' );
		expect( updates[ 0 ].attributes.content ).toContain( '>New title</a>' );
	} );

	it( 'refreshes a renamed person inside a table cell and keeps the rest', () => {
		const updates = rewriteBlockMentions(
			[ paragraph, table ],
			'people',
			( html ) =>
				rewritePersonSnapshots( html, () => ( { name: 'New Name' } ) )
		);

		expect( updates ).toHaveLength( 1 );
		const cell = updates[ 0 ].attributes.body[ 0 ].cells[ 0 ];
		expect( cell.tag ).toBe( 'td' );
		expect( cell.content ).toContain( '>New Name</span>' );
	} );
} );

describe( 'mention snapshot rewrite helper', () => {
	it( 'collects distinct mention target ids', () => {
		const ids = collectMentionIdsFromHTML(
			'<a data-crtxt-mention="2">A</a><a data-crtxt-mention="2">A</a><a data-crtxt-mention="3">B</a>'
		);

		expect( ids ).toEqual( [ 2, 3 ] );
	} );

	it( 'updates old title and href snapshots', () => {
		const result = rewriteMentionSnapshots(
			'<span>See <a class="cortext-mention" data-crtxt-mention="2" data-crtxt-path="old-2" data-crtxt-icon-emoji="O" data-crtxt-collection-color="3" style="--cortext-mention-icon-color: #111;" href="/old">Old</a></span>',
			new Map( [
				[
					2,
					{
						title: 'Fresh',
						href: '/fresh-2',
						path: 'fresh-2',
						icon: '{"type":"emoji","value":"F"}',
					},
				],
			] )
		);

		expect( result.changed ).toBe( true );
		expect( result.html ).toContain( 'data-crtxt-mention="2"' );
		expect( result.html ).not.toContain( 'data-crtxt-icon' );
		expect( result.html ).not.toContain( 'data-crtxt-collection-color' );
		expect( result.html ).not.toContain( 'data-crtxt-path' );
		expect( result.html ).not.toContain( 'style=' );
		expect( result.html ).toContain( 'href="/fresh-2"' );
		expect( result.html ).toContain( '>Fresh</a>' );
		expect( result.html ).not.toContain( 'cortext-mention__label' );
	} );

	it( 'leaves up-to-date or unresolved snapshots alone', () => {
		const html =
			'<a class="cortext-mention" data-crtxt-mention="2" href="/fresh-2">Fresh</a>';

		expect(
			rewriteMentionSnapshots(
				html,
				new Map( [ [ 2, { title: 'Fresh', href: '/fresh-2' } ] ] )
			)
		).toEqual( { html, changed: false } );

		expect( rewriteMentionSnapshots( html, new Map() ) ).toEqual( {
			html,
			changed: false,
		} );
	} );
} );

describe( 'property snapshot rewrite helper', () => {
	const reference = ( text, extra = '' ) =>
		`<p>By <span class="cortext-property" data-crtxt-property="12"${ extra }>${ text }</span></p>`;

	it( 'collects distinct property keys', () => {
		const html =
			'<span class="cortext-property" data-crtxt-property="12">A</span><span class="cortext-property" data-crtxt-property="12">A</span><span class="cortext-property" data-crtxt-property="created_by">B</span>';

		expect( collectPropertyKeysFromHTML( html ) ).toEqual( [
			'12',
			'created_by',
		] );
	} );

	it( 'puts the current value in place of an old snapshot', () => {
		const result = rewritePropertySnapshots(
			reference( 'Old' ),
			new Map( [ [ '12', { html: 'Ada', empty: false } ] ] )
		);

		expect( result.changed ).toBe( true );
		expect( result.html ).toContain( '>Ada</span>' );
	} );

	it( 'flags a property that became empty and shows its name', () => {
		const result = rewritePropertySnapshots(
			reference( 'Ada' ),
			new Map( [ [ '12', { html: 'Author', empty: true } ] ] )
		);

		expect( result.html ).toContain( 'data-crtxt-empty="true"' );
		expect( result.html ).toContain( '>Author</span>' );
	} );

	it( 'drops the flag once the property has a value again', () => {
		const result = rewritePropertySnapshots(
			reference( 'Author', ' data-crtxt-empty="true"' ),
			new Map( [ [ '12', { html: 'Ada', empty: false } ] ] )
		);

		expect( result.html ).not.toContain( 'data-crtxt-empty' );
		expect( result.html ).toContain( '>Ada</span>' );
	} );

	it( 'strikes out a property the row no longer has and keeps its text', () => {
		const result = rewritePropertySnapshots(
			reference( 'Ada' ),
			new Map( [ [ '12', { missing: true } ] ] )
		);

		expect( result.html ).toContain( 'data-crtxt-missing="true"' );
		expect( result.html ).toContain( '>Ada</span>' );
	} );

	it( 'brings a missing property back once the row has it again', () => {
		const result = rewritePropertySnapshots(
			reference( 'Ada', ' data-crtxt-missing="true"' ),
			new Map( [ [ '12', { html: 'Grace', empty: false } ] ] )
		);

		expect( result.html ).not.toContain( 'data-crtxt-missing' );
		expect( result.html ).toContain( '>Grace</span>' );
	} );

	it( 'settles after one pass with chips, a check and a link', () => {
		const snapshots = new Map( [
			[
				'12',
				{
					html: '<span class="cortext-chip cortext-chip--purple">Nocturnal</span> <span class="cortext-property__check is-checked"><span class="cortext-property__hidden">Yes</span></span> <a class="cortext-property__link" href="https://example.com/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">https://example.com/?a=1&amp;b=2</a>',
					empty: false,
				},
			],
		] );

		const first = rewritePropertySnapshots( reference( 'Old' ), snapshots );
		const second = rewritePropertySnapshots( first.html, snapshots );

		expect( first.changed ).toBe( true );
		expect( first.html ).toContain( 'cortext-chip--purple' );
		expect( second ).toEqual( { html: first.html, changed: false } );
	} );

	it( 'leaves current snapshots and unknown properties alone', () => {
		const html = reference( 'Ada' );

		expect(
			rewritePropertySnapshots(
				html,
				new Map( [ [ '12', { html: 'Ada', empty: false } ] ] )
			)
		).toEqual( { html, changed: false } );
		expect( rewritePropertySnapshots( html, new Map() ) ).toEqual( {
			html,
			changed: false,
		} );
	} );
} );

describe( 'property snapshots for the open row', () => {
	const createdBy = { id: 'created_by', label: 'Created by' };
	const blocks = [
		{
			clientId: 'a',
			name: 'core/paragraph',
			attributes: {
				content:
					'<span class="cortext-property" data-crtxt-property="created_by">x</span><span class="cortext-property" data-crtxt-property="99">y</span>',
			},
			innerBlocks: [],
		},
	];
	let postType = 'crtxt_document';
	const select = ( store ) => {
		if ( store === blockEditorStore ) {
			return { getBlocks: () => blocks };
		}
		if ( store === editorStore ) {
			return {
				getCurrentPostId: () => 7,
				getCurrentPostType: () => postType,
			};
		}
		return { getEditedEntityRecord: () => ( { id: 7 } ) };
	};

	afterEach( () => {
		postType = 'crtxt_document';
	} );

	it( 'shows the values a previewed revision stored', () => {
		const status = {
			id: 'field-12',
			recordId: 12,
			label: 'Status',
			cortextFieldType: 'text',
			editable: true,
		};
		selectRowPropertyState.mockReturnValue( {
			fields: [ status ],
			isPartial: false,
		} );
		const statusBlocks = [
			{
				clientId: 'b',
				name: 'core/paragraph',
				attributes: {
					content:
						'<span class="cortext-property" data-crtxt-property="12">Booked</span>',
				},
				innerBlocks: [],
			},
		];
		const previewSelect = ( store ) => {
			if ( store === blockEditorStore ) {
				return { getBlocks: () => statusBlocks };
			}
			if ( store === editorStore ) {
				return {
					getCurrentPostId: () => 7,
					getCurrentPostType: () => postType,
					isRevisionsMode: () => true,
					getCurrentRevision: () => ( {
						id: 90,
						meta: { 'field-12': 'Planning' },
					} ),
				};
			}
			return {
				getEditedEntityRecord: () => ( {
					id: 7,
					meta: { 'field-12': 'Booked' },
				} ),
			};
		};

		expect(
			selectPropertySnapshots( previewSelect ).get( '12' ).text
		).toBe( 'Planning' );
	} );

	it( 'marks a property the row lacks as missing', () => {
		selectRowPropertyState.mockReturnValue( {
			fields: [ createdBy ],
			isPartial: false,
		} );

		const snapshots = selectPropertySnapshots( select );

		expect( snapshots.get( 'created_by' ) ).toEqual( {
			text: 'Created by',
			html: 'Created by',
			empty: true,
		} );
		expect( snapshots.get( '99' ) ).toEqual( { missing: true } );
	} );

	it( "leaves alone a property that may live in a collection the user can't read", () => {
		selectRowPropertyState.mockReturnValue( {
			fields: [ createdBy ],
			isPartial: true,
		} );

		const snapshots = selectPropertySnapshots( select );

		expect( snapshots.has( 'created_by' ) ).toBe( true );
		expect( snapshots.has( '99' ) ).toBe( false );
	} );

	it( 'waits for the row properties to load', () => {
		selectRowPropertyState.mockReturnValue( null );

		expect( selectPropertySnapshots( select ).size ).toBe( 0 );
	} );

	it( "leaves a template's references as blanks", () => {
		postType = 'crtxt_template';
		selectRowPropertyState.mockClear();

		expect( selectPropertySnapshots( select ).size ).toBe( 0 );
		expect( selectRowPropertyState ).not.toHaveBeenCalled();
	} );
} );

describe( 'property references outside the editor', () => {
	const paragraph = ( content, innerBlocks = [] ) => ( {
		clientId: `block-${ content.length }-${ innerBlocks.length }`,
		name: 'core/paragraph',
		attributes: { content },
		innerBlocks,
	} );
	const reference =
		'By <span class="cortext-property" data-crtxt-property="12">Old</span>';

	it( 'shows current values in nested blocks and leaves the rest alone', () => {
		const inner = paragraph( reference );
		const plain = paragraph( 'No references' );
		const blocks = [ { ...plain, innerBlocks: [ inner ] } ];

		const result = withPropertySnapshots(
			blocks,
			new Map( [ [ '12', { text: 'New', html: 'New', empty: false } ] ] )
		);

		expect( result[ 0 ].attributes ).toBe( plain.attributes );
		expect( result[ 0 ].innerBlocks[ 0 ].attributes.content ).toContain(
			'>New</span>'
		);
		expect( blocks[ 0 ].innerBlocks[ 0 ].attributes.content ).toBe(
			reference
		);
	} );

	it( 'returns the same blocks when nothing changes', () => {
		const blocks = [ paragraph( reference ) ];

		expect( withPropertySnapshots( blocks, new Map() ) ).toBe( blocks );
	} );
} );
