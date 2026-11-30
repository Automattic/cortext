// The real package pulls in ESM-only code Jest can't parse; only the store
// key is read here.
jest.mock( '@wordpress/editor', () => ( { store: 'core/editor' } ) );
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

import apiFetch from '@wordpress/api-fetch';
import { fetchCortextLinkSuggestions } from '../../../src/components/fetchCortextLinkSuggestions';
import { renderToString } from '@wordpress/element';
import { waitFor } from '@testing-library/react';
import {
	fetchMentionOptions,
	getMentionCompletion,
	getMentionOptionLabel,
	matchesWordStart,
	mentionCompleter,
	withCortextMentionCompleter,
} from '../../../src/components/mention/completer';
import { RichTextData } from '@wordpress/rich-text';
import { store as blockEditorStore } from '@wordpress/block-editor';

// Register both formats, as the editor does, so rich text stores mentions and
// property references as non-editable replacements.
import '../../../src/components/mention/format';
import '../../../src/components/mention/propertyFormat';

import {
	attributeHTML,
	collectMentionIdsFromHTML,
	collectPropertyKeysFromHTML,
	retainMentionIconHydratorsForEditorDocument,
	rewriteMentionSnapshots,
	rewritePropertySnapshots,
	selectPropertySnapshots,
} from '../../../src/components/mention/CortextMentions';
import { selectRowPropertyState } from '../../../src/utils/rowPropertyFields';
import {
	hydrateMentionIcons,
	hydrateMentionWpIconMasks,
	mentionEmojiFromIcon,
	mentionIconForRecord,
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

	it( 'labels document options by title', () => {
		expect(
			getMentionOptionLabel( {
				kind: 'document',
				title: 'Project Brief',
			} )
		).toBe( 'Project Brief' );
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
			path: '/wp/v2/crtxt_documents/33?context=edit&_fields=id,meta,cortext_defines_trait,cortext_in_tree',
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
			path: '/wp/v2/crtxt_documents/289?context=edit&_fields=id,meta,cortext_defines_trait,cortext_in_tree',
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

describe( 'mention snapshot rewrite helper', () => {
	it( 'collects distinct mention target ids', () => {
		const ids = collectMentionIdsFromHTML(
			'<a data-crtxt-mention="2">A</a><a data-crtxt-mention="2">A</a><a data-crtxt-mention="3">B</a>'
		);

		expect( ids ).toEqual( [ 2, 3 ] );
	} );

	it( 'reads mentions from rich text attributes', () => {
		const html =
			'See <a class="cortext-mention" data-crtxt-mention="4">D</a>';
		const value = RichTextData.fromHTMLString( html );

		expect( attributeHTML( value ) ).toContain( 'data-crtxt-mention="4"' );
		expect( collectMentionIdsFromHTML( value ) ).toEqual( [ 4 ] );
		expect( attributeHTML( { not: 'html' } ) ).toBeNull();
		expect(
			attributeHTML( RichTextData.fromHTMLString( 'Plain <b>text</b>' ) )
		).toBeNull();
	} );

	it( 'updates old title and href snapshots', () => {
		const result = rewriteMentionSnapshots(
			'<span>See <a class="cortext-mention" data-crtxt-mention="2" data-crtxt-path="old-2" data-crtxt-icon-emoji="O" style="--cortext-mention-icon-color: #111;" href="/old">Old</a></span>',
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

	it( 'collects distinct property keys from rich text', () => {
		const value = RichTextData.fromHTMLString(
			'<span class="cortext-property" data-crtxt-property="12">A</span><span class="cortext-property" data-crtxt-property="12">A</span><span class="cortext-property" data-crtxt-property="created_by">B</span>'
		);

		expect( collectPropertyKeysFromHTML( value ) ).toEqual( [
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
	const select = ( store ) => {
		if ( store === blockEditorStore ) {
			return { getBlocks: () => blocks };
		}
		if ( store === 'core/editor' ) {
			return {
				getCurrentPostId: () => 7,
				getCurrentPostType: () => 'crtxt_document',
			};
		}
		return { getEditedEntityRecord: () => ( { id: 7 } ) };
	};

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
} );
