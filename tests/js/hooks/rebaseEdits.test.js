import rebaseEdits, { canJoinEdits } from '../../../src/hooks/rebaseEdits';

const base = {
	title: { raw: 'Title' },
	content: { raw: 'Old' },
	meta: { icon: '', owner: 'Ada', links: [ 1 ] },
};
const latest = {
	title: { raw: 'New title' },
	content: { raw: 'New' },
	meta: { icon: '', owner: 'Grace', links: [ 1, 2 ] },
};

describe( 'rebaseEdits', () => {
	it( 'keeps the properties changed here and takes the rest from the newer document', () => {
		expect(
			rebaseEdits(
				{ meta: { ...base.meta, icon: 'star' } },
				base,
				latest
			)
		).toEqual( { meta: { ...latest.meta, icon: 'star' } } );
	} );

	it( 'keeps the text and the title', () => {
		const content = () => 'Mine';
		expect(
			rebaseEdits( { content, title: 'My title' }, base, latest )
		).toEqual( { content, title: 'My title' } );
	} );

	it( 'drops what the newer document already says', () => {
		expect(
			rebaseEdits(
				{
					title: 'New title',
					meta: { ...base.meta, owner: 'Grace' },
				},
				base,
				latest
			)
		).toEqual( {} );
		expect( rebaseEdits( undefined, base, latest ) ).toEqual( {} );
	} );

	it( "drops what wasn't changed here", () => {
		const content = 'Old';
		expect(
			rebaseEdits( { content, title: 'My title' }, base, latest )
		).toEqual( { title: 'My title' } );
	} );
} );

describe( 'a template', () => {
	const KEY = 'cortext_template_field_values';
	const withValues = ( values, rest = {} ) => ( {
		title: { raw: 'Trip' },
		content: { raw: 'Old' },
		meta: { icon: '', [ KEY ]: values },
		...rest,
	} );
	const before = withValues( { city: 'Lisbon', owner: '' } );
	const after = withValues( { city: 'Porto', owner: '' } );
	const edit = ( values ) => ( { meta: { icon: '', [ KEY ]: values } } );

	it( 'joins the values changed here with the ones changed elsewhere', () => {
		const edits = rebaseEdits(
			edit( { city: 'Lisbon', owner: 'Ada' } ),
			before,
			after
		);
		expect( edits ).toEqual( edit( { city: 'Porto', owner: 'Ada' } ) );
		expect( canJoinEdits( edits, before, after ) ).toBe( true );
	} );

	it( 'asks about a value that both changed', () => {
		const edits = rebaseEdits(
			edit( { city: 'Braga', owner: 'Ada' } ),
			before,
			after
		);
		expect( edits ).toEqual( edit( { city: 'Braga', owner: 'Ada' } ) );
		expect( canJoinEdits( edits, before, after ) ).toBe( false );
	} );

	it( 'asks about the text, the title and any other meta', () => {
		for ( const edits of [
			{ content: 'Mine' },
			{ title: 'Mine' },
			{ meta: { ...after.meta, icon: 'star' } },
			{ ...edit( { city: 'Porto', owner: 'Ada' } ), content: 'Mine' },
		] ) {
			expect( canJoinEdits( edits, before, after ) ).toBe( false );
		}
	} );
} );
