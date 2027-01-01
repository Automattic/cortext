import rebaseEdits from '../../../src/hooks/rebaseEdits';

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
