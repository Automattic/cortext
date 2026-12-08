/**
 * Tests for `src/components/mention/revertMention.js`: undoing a trait added
 * with `#` puts back what was typed in place of its link, but only when it's
 * clear which link that is.
 */

import '../../../src/components/mention/format';
import { RichTextData } from '@wordpress/rich-text';
import {
	mentionToText,
	revertMentionInBlock,
	typedTrigger,
} from '../../../src/components/mention/revertMention';

const tasks =
	'<a class="cortext-mention" data-crtxt-mention="3" href="/tasks-3">Tasks</a>';
const people =
	'<a class="cortext-mention" data-crtxt-mention="4" href="/people-4">People</a>';

describe( 'mentionToText', () => {
	it( 'puts back the typed text in place of the mention', () => {
		expect(
			mentionToText( `For the book club ${ tasks } today`, 3, '#Tas' )
		).toEqual( { html: 'For the book club #Tas today', index: 18 } );
	} );

	it( 'keeps accents in the typed text', () => {
		expect( mentionToText( `Mis ${ tasks } `, 3, '#canción' ).html ).toBe(
			'Mis #canción '
		);
	} );

	it( 'keeps mentions of other documents', () => {
		const { html } = mentionToText(
			`${ people } and ${ tasks } `,
			3,
			'#Tas'
		);
		expect( html ).toContain( 'data-crtxt-mention="4"' );
		expect( html ).not.toContain( 'data-crtxt-mention="3"' );
		expect( html ).toMatch( /People<\/a> and #Tas $/ );
	} );

	it( 'leaves the text alone when the mention is gone', () => {
		expect(
			mentionToText( `Book club ${ people }`, 3, '#Tas' )
		).toBeNull();
	} );

	it( 'leaves the text alone when it is unclear which mention to swap', () => {
		expect(
			mentionToText( `${ tasks } and ${ tasks }`, 3, '#Tas' )
		).toBeNull();
	} );
} );

describe( 'typedTrigger', () => {
	function registryWith( html, offset ) {
		return {
			select: () => ( {
				getSelectionStart: () => ( {
					clientId: 'block-1',
					attributeKey: 'content',
					offset,
				} ),
				getBlock: () => ( { attributes: { content: html } } ),
			} ),
		};
	}

	it( 'reads the text from the last # to the caret, accents included', () => {
		const html = 'Ver #2026 y #canción después';
		expect( typedTrigger( registryWith( html, 20 ) ) ).toEqual( {
			clientId: 'block-1',
			attributeKey: 'content',
			text: '#canción',
		} );
	} );

	it( 'returns no text when there is no #', () => {
		expect( typedTrigger( registryWith( 'Plain', 5 ) ).text ).toBe( '' );
	} );
} );

describe( 'revertMentionInBlock', () => {
	it( 'puts the text back and keeps the caret after it', () => {
		const updateBlockAttributes = jest.fn();
		const selectionChange = jest.fn();
		const selection = {
			clientId: 'block-1',
			attributeKey: 'content',
			offset: 12,
		};
		const registry = {
			select: () => ( {
				getBlock: () => ( {
					attributes: {
						content: RichTextData.fromHTMLString(
							`Book club ${ tasks } `
						),
					},
				} ),
				getSelectionStart: () => selection,
				getSelectionEnd: () => selection,
			} ),
			dispatch: () => ( { updateBlockAttributes, selectionChange } ),
		};

		revertMentionInBlock(
			registry,
			{ clientId: 'block-1', attributeKey: 'content', text: '#Tas' },
			3
		);

		expect(
			String( updateBlockAttributes.mock.calls[ 0 ][ 1 ].content )
		).toBe( 'Book club #Tas ' );
		expect( selectionChange ).toHaveBeenCalledWith(
			'block-1',
			'content',
			15,
			15
		);
	} );
} );
