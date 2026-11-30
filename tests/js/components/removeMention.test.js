/**
 * Tests for `src/components/mention/removeMention.js`: undoing a trait added
 * with `#` takes its link out of the text, but only when it's clear which
 * link that is.
 */

import '../../../src/components/mention/format';
import { withoutMention } from '../../../src/components/mention/removeMention';

const tasks =
	'<a class="cortext-mention" data-crtxt-mention="3" href="/tasks-3">Tasks</a>';
const people =
	'<a class="cortext-mention" data-crtxt-mention="4" href="/people-4">People</a>';

describe( 'withoutMention', () => {
	it( 'removes the mention and the space after it', () => {
		expect(
			withoutMention( `For the book club ${ tasks } today`, 3 )
		).toBe( 'For the book club today' );
	} );

	it( 'removes a mention at the end with its non-breaking space', () => {
		expect( withoutMention( `Book club ${ tasks }&nbsp;`, 3 ) ).toBe(
			'Book club '
		);
	} );

	it( 'keeps mentions of other documents', () => {
		const html = withoutMention( `${ people } and ${ tasks } `, 3 );
		expect( html ).toContain( 'data-crtxt-mention="4"' );
		expect( html ).not.toContain( 'data-crtxt-mention="3"' );
		expect( html ).toMatch( /People<\/a> and $/ );
	} );

	it( 'leaves the text alone when the mention is gone', () => {
		expect( withoutMention( `Book club ${ people }`, 3 ) ).toBeNull();
	} );

	it( 'leaves the text alone when it is unclear which mention to remove', () => {
		expect( withoutMention( `${ tasks } and ${ tasks }`, 3 ) ).toBeNull();
	} );
} );
