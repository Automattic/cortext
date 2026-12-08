/**
 * Tests for `src/documents/traitNotices.js`: what the snackbar says after a
 * trait is added or removed, and that its Undo sends the change back.
 */

jest.mock( '../../../src/documents/writeTraits', () => ( {
	undoTraitChange: jest.fn(),
} ) );

jest.mock( '../../../src/hooks/traitRemovalRequests', () => ( {
	prepareTraitRemovals: jest.fn(),
} ) );

jest.mock( '../../../src/utils/siteDate', () => ( {
	siteLocale: () => 'en-US',
} ) );

import { undoTraitChange } from '../../../src/documents/writeTraits';
import { prepareTraitRemovals } from '../../../src/hooks/traitRemovalRequests';
import {
	notifyTraitAdded,
	notifyTraitRemoved,
} from '../../../src/documents/traitNotices';

const books = { id: 1, title: 'Books', singular_name: 'Book', active: true };
const authors = {
	id: 3,
	title: 'Authors',
	singular_name: 'Author',
	active: true,
};
const people = { id: 4, title: 'People', singular_name: 'Person' };
const agents = { id: 5, title: 'Agents', singular_name: 'Agent' };

let ctx;
const invalidate = jest.fn();
const mockRelease = jest.fn();

function added( response, extra = {} ) {
	notifyTraitAdded( ctx, {
		documentId: 7,
		collection: { id: 3 },
		response,
		invalidateResolution: invalidate,
		...extra,
	} );
	return ctx.createSuccessNotice.mock.calls[ 0 ];
}

beforeEach( () => {
	ctx = { createSuccessNotice: jest.fn(), createErrorNotice: jest.fn() };
	undoTraitChange.mockReset().mockResolvedValue( {} );
	prepareTraitRemovals.mockReset().mockResolvedValue( mockRelease );
	mockRelease.mockReset();
} );

describe( 'notifyTraitAdded', () => {
	it( 'names the trait when nothing came with it', () => {
		const [ message ] = added( {
			collections: [ books, authors ],
			added: [ 3 ],
			removed: [],
		} );

		expect( message ).toBe( 'Added “Author”.' );
	} );

	it( 'names the trait that came with it and why', () => {
		const [ message ] = added( {
			collections: [ books, authors, people ],
			added: [ 3, 4 ],
			removed: [],
		} );

		expect( message ).toBe(
			'Added “Author”. It comes with “Person”, since Authors are a kind of People.'
		);
	} );

	it( 'lists every trait a chain of kinds brought', () => {
		const [ message ] = added( {
			collections: [ books, authors, people, agents ],
			added: [ 3, 4, 5 ],
			removed: [],
		} );

		expect( message ).toBe(
			'Added “Author”. It comes with “Person” and “Agent” too.'
		);
	} );

	it( 'leaves out a trait the user cannot read and one the document already had', () => {
		const [ message ] = added( {
			collections: [ books, authors, people, { id: 6, readable: false } ],
			added: [ 3, 6 ],
			removed: [],
		} );

		expect( message ).toBe( 'Added “Author”.' );
	} );

	it( 'undoes the whole change, then runs what follows the Undo', async () => {
		const afterUndo = jest.fn();
		const response = {
			collections: [ books, authors, people ],
			added: [ 3, 4 ],
			removed: [],
		};
		const [ , options ] = added( response, { afterUndo } );

		expect( options ).toMatchObject( {
			id: 'cortext-trait-change',
			type: 'snackbar',
		} );
		await options.actions[ 0 ].onClick();

		expect( prepareTraitRemovals ).toHaveBeenCalledWith( 7, [ 3, 4 ] );
		expect( undoTraitChange ).toHaveBeenCalledWith(
			7,
			response,
			invalidate
		);
		expect( mockRelease ).toHaveBeenCalled();
		expect( afterUndo ).toHaveBeenCalled();
	} );

	it( 'keeps every trait when their pending edits could not be saved', async () => {
		prepareTraitRemovals.mockRejectedValue( new Error( 'Nope' ) );
		const [ , options ] = added( {
			collections: [ books, authors ],
			added: [ 3 ],
			removed: [],
		} );

		await options.actions[ 0 ].onClick();

		expect( undoTraitChange ).not.toHaveBeenCalled();
		expect( ctx.createErrorNotice ).toHaveBeenCalledWith(
			'Nope',
			expect.objectContaining( { type: 'snackbar' } )
		);
	} );

	it( 'says nothing when the document already had the trait', () => {
		added( { collections: [ books, authors ], added: [], removed: [] } );

		expect( ctx.createSuccessNotice ).not.toHaveBeenCalled();
	} );
} );

describe( 'notifyTraitRemoved', () => {
	function removed( response ) {
		notifyTraitRemoved( ctx, {
			documentId: 7,
			collection: authors,
			response,
			invalidateResolution: invalidate,
		} );
		return ctx.createSuccessNotice.mock.calls[ 0 ];
	}

	it( 'says the values are kept, and undoes the removal', async () => {
		const response = {
			collections: [ books ],
			added: [],
			removed: [ 3 ],
		};
		const [ message, options ] = removed( response );

		expect( message ).toBe(
			'Removed “Author”. Its values are saved and come back if you add it again.'
		);
		await options.actions[ 0 ].onClick();
		expect( undoTraitChange ).toHaveBeenCalledWith(
			7,
			response,
			invalidate
		);
	} );

	it( 'says nothing when another trait keeps it on the document', () => {
		removed( {
			collections: [ books, authors, people ],
			added: [],
			removed: [],
		} );

		expect( ctx.createSuccessNotice ).not.toHaveBeenCalled();
	} );

	it( 'says a page without live traits is a regular page again', () => {
		const [ message ] = removed( {
			collections: [ { ...books, active: false } ],
			added: [],
			removed: [ 3 ],
		} );

		expect( message ).toBe(
			'Removed “Author”. Its values are saved and come back if you add it again. It’s a regular page again.'
		);
	} );
} );
