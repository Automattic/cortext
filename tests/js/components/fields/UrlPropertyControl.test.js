import { act, fireEvent, render, screen } from '@testing-library/react';

import UrlPropertyControl from '../../../../src/components/fields/UrlPropertyControl';
import {
	refreshUrlTitle,
	requestUrlTitle,
} from '../../../../src/utils/urlTitles';

const mockCreateErrorNotice = jest.fn();
jest.mock( '@wordpress/data', () => ( {
	...jest.requireActual( '@wordpress/data' ),
	useDispatch: () => ( { createErrorNotice: mockCreateErrorNotice } ),
} ) );
jest.mock( '../../../../src/utils/urlTitles', () => ( {
	readUrlTitle: () => null,
	refreshUrlTitle: jest.fn(),
	requestUrlTitle: jest.fn(),
	subscribeToUrlTitles: () => () => {},
} ) );

const URL = 'https://example.com/post';

function renderControl( props = {} ) {
	const onChange = jest.fn();
	const view = render(
		<UrlPropertyControl
			label="Link"
			rowId={ 1 }
			fieldId="field-7"
			value={ URL }
			meta={ { 'url-title-7': { url: URL, title: 'A post' } } }
			canLoad
			onChange={ onChange }
			{ ...props }
		/>
	);
	return { ...view, onChange };
}

const edit = () =>
	fireEvent.click( screen.getByRole( 'button', { name: 'Edit link' } ) );
const input = () => screen.getByRole( 'textbox', { name: 'Link' } );

describe( 'UrlPropertyControl', () => {
	beforeEach( () => jest.clearAllMocks() );

	it( 'names the link by its title and keeps the address on hover', () => {
		renderControl();

		const link = screen.getByRole( 'link', { name: 'A post' } );
		expect( link ).toHaveAttribute( 'href', URL );
		expect( link ).toHaveAttribute( 'title', URL );
		expect( requestUrlTitle ).not.toHaveBeenCalled();
	} );

	it( 'asks for a missing title only once the address is saved', () => {
		const { unmount } = renderControl( { meta: {}, canLoad: false } );
		expect(
			screen.getByRole( 'link', { name: 'example.com/post' } )
		).toBeInTheDocument();
		expect( requestUrlTitle ).not.toHaveBeenCalled();
		unmount();

		renderControl( { meta: {} } );
		expect( requestUrlTitle ).toHaveBeenCalledWith( 1, 'field-7', URL );
	} );

	it( 'edits the full address and saves it once, on Enter', () => {
		const { onChange } = renderControl();
		edit();
		expect( input() ).toHaveValue( URL );
		expect( input() ).toHaveFocus();

		fireEvent.change( input(), {
			target: { value: 'https://example.org' },
		} );
		expect( onChange ).not.toHaveBeenCalled();
		fireEvent.keyDown( input(), { key: 'Enter' } );

		expect( onChange ).toHaveBeenCalledTimes( 1 );
		expect( onChange ).toHaveBeenCalledWith( 'https://example.org' );
		expect(
			screen.getByRole( 'button', { name: 'Edit link' } )
		).toHaveFocus();
	} );

	it( 'drops the edit on Escape', () => {
		const { onChange } = renderControl();
		edit();
		fireEvent.change( input(), { target: { value: 'nope' } } );
		fireEvent.keyDown( input(), { key: 'Escape' } );

		expect( onChange ).not.toHaveBeenCalled();
		expect( screen.getByRole( 'link', { name: 'A post' } ) ).toBeVisible();
	} );

	it( 'saves an edit when the panel goes away', () => {
		const { onChange, unmount } = renderControl();
		edit();
		fireEvent.change( input(), { target: { value: '' } } );
		unmount();

		expect( onChange ).toHaveBeenCalledWith( '' );
	} );

	it( 'types an address in an empty property', () => {
		const { onChange } = renderControl( { value: '' } );
		act( () => input().focus() );
		fireEvent.change( input(), { target: { value: URL } } );
		fireEvent.blur( input() );

		expect( onChange ).toHaveBeenCalledTimes( 1 );
		expect( onChange ).toHaveBeenCalledWith( URL );
	} );

	it.each( [
		[ true, 0 ],
		[ false, 1 ],
	] )( 'refreshes the title (loaded: %s)', async ( loaded, notices ) => {
		refreshUrlTitle.mockResolvedValue( loaded );
		const { onChange } = renderControl();
		edit();
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Refresh title' } )
			);
		} );

		expect( refreshUrlTitle ).toHaveBeenCalledWith( 1, 'field-7' );
		expect( onChange ).not.toHaveBeenCalled();
		expect( mockCreateErrorNotice ).toHaveBeenCalledTimes( notices );
	} );
} );
