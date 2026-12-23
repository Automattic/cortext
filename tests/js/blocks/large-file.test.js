import { fireEvent, render, screen } from '@testing-library/react';

import Edit from '../../../src/blocks/large-file/edit';

const mockReplaceBlock = jest.fn();

jest.mock( '@wordpress/block-editor', () => ( {
	BlockIcon: () => null,
	MediaUploadCheck: ( { children } ) => children,
	store: 'core/block-editor',
	useBlockProps: () => ( {} ),
} ) );
jest.mock( '@wordpress/blocks', () => ( {
	createBlock: ( name, attributes ) => ( { name, attributes } ),
} ) );
jest.mock( '@wordpress/data', () => ( {
	...jest.requireActual( '@wordpress/data' ),
	useDispatch: () => ( { replaceBlock: mockReplaceBlock } ),
} ) );
jest.mock(
	'../../../src/components/MediaPicker',
	() =>
		( { onSelect, render: trigger } ) =>
			trigger( {
				open: () =>
					onSelect( { id: 7, url: '/tram.png', alt: 'Tram' } ),
			} )
);

const image = {
	path: 'Photos/my %26 castle.png',
	size: 148 * 1024 * 1024 - 10,
	kind: 'image',
};

describe( 'large file notice', () => {
	beforeAll( () => {
		window.ResizeObserver = class {
			observe() {}
			unobserve() {}
			disconnect() {}
		};
	} );

	afterEach( () => {
		delete window.cortextSettings;
		mockReplaceBlock.mockClear();
	} );

	it( 'says which image it is and what to do', () => {
		const { container } = render( <Edit attributes={ image } /> );

		expect(
			screen.getByText( 'Image too large to copy' )
		).toBeInTheDocument();
		expect( container ).toHaveTextContent(
			'my & castle.png is 148 MB. Cortext copies files up to 100 MB. Save a smaller one with the same name and it will show here.'
		);
		expect( screen.queryByText( 'Show in folder' ) ).toBeNull();
	} );

	it( 'shows the file in its folder in the desktop app', () => {
		window.cortextSettings = { isDesktop: true };
		const open = jest.spyOn( window, 'open' ).mockReturnValue( null );
		render( <Edit attributes={ image } /> );

		fireEvent.click( screen.getByText( 'Show in folder' ) );

		expect( open ).toHaveBeenCalledWith(
			'http://localhost/?cortext_show_in_folder=Photos%2Fmy%20%26%20castle.png'
		);
		open.mockRestore();
	} );

	it( 'gives its place to another image', () => {
		render( <Edit attributes={ image } clientId="notice" /> );

		fireEvent.click( screen.getByText( 'Use another image' ) );

		expect( mockReplaceBlock ).toHaveBeenCalledWith( 'notice', {
			name: 'core/image',
			attributes: {
				id: 7,
				url: '/tram.png',
				alt: 'Tram',
				sizeSlug: 'full',
				linkDestination: 'none',
			},
		} );
	} );

	it.each( [
		[ 'ride.mp4', 'video', 'Video too large to copy' ],
		[ 'fado.mp3', 'audio', 'Audio too large to copy' ],
		[ 'Plan.PDF', 'file', 'PDF too large to copy' ],
		[ 'maps.zip', 'file', 'File too large to copy' ],
	] )( 'is one line for %s', ( path, kind, label ) => {
		const { container } = render(
			<Edit attributes={ { ...image, path, kind } } />
		);

		expect( screen.getByText( label ) ).toBeInTheDocument();
		expect( container ).toHaveTextContent( `${ path }, 148 MB.` );
		expect( screen.queryByText( 'Use another image' ) ).toBeNull();
	} );
} );
