import { act, render, screen, waitFor } from '@testing-library/react';

jest.mock( '@wordpress/i18n', () => ( {
	__: ( value ) => value,
	sprintf: ( format, ...args ) =>
		args.reduce( ( text, arg ) => text.replace( '%s', arg ), format ),
} ) );

jest.mock( '@wordpress/components', () => {
	const ReactLib = require( 'react' );
	return {
		__esModule: true,
		ComboboxControl: jest.fn( ( { label } ) =>
			ReactLib.createElement(
				'div',
				{ 'data-testid': 'combobox' },
				label
			)
		),
		Notice: ( { children } ) =>
			ReactLib.createElement( 'div', { role: 'alert' }, children ),
		Spinner: () =>
			ReactLib.createElement( 'div', { 'data-testid': 'spinner' } ),
		__experimentalHeading: ( { children } ) =>
			ReactLib.createElement( 'h2', null, children ),
		__experimentalText: ( { children } ) =>
			ReactLib.createElement( 'span', null, children ),
		__experimentalVStack: ( { children, className } ) =>
			ReactLib.createElement( 'div', { className }, children ),
	};
} );

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

const mockCreateSuccessNotice = jest.fn();
const mockCreateErrorNotice = jest.fn();
jest.mock( '@wordpress/data', () => ( {
	useDispatch: () => ( {
		createSuccessNotice: mockCreateSuccessNotice,
		createErrorNotice: mockCreateErrorNotice,
	} ),
} ) );

jest.mock( '@wordpress/notices', () => ( { store: 'core/notices' } ) );

jest.mock( '@wordpress/dataviews/wp', () => {
	const ReactLib = require( 'react' );
	return {
		__esModule: true,
		DataViews: jest.fn( ( { data, fields } ) =>
			ReactLib.createElement(
				'div',
				null,
				data.map( ( item ) =>
					ReactLib.createElement(
						'div',
						{ key: item.id, role: 'row' },
						fields.map( ( field ) =>
							ReactLib.createElement(
								'span',
								{ key: field.id },
								field.render
									? field.render( { item } )
									: field.getValue( { item } )
							)
						)
					)
				)
			)
		),
		filterSortAndPaginate: ( data ) => ( {
			data,
			paginationInfo: { totalItems: data.length, totalPages: 1 },
		} ),
	};
} );

import apiFetch from '@wordpress/api-fetch';
import { ComboboxControl } from '@wordpress/components';
import { DataViews } from '@wordpress/dataviews/wp';

import MembersPane from '../../../src/components/MembersPane';

const ADA = {
	id: 1,
	name: 'Ada',
	email: 'ada@example.test',
	role: 'Administrator',
	isAdmin: true,
	isCurrentUser: true,
};
const ANN = {
	...ADA,
	id: 2,
	name: 'Ann',
	role: 'Author',
	isAdmin: false,
	isCurrentUser: false,
};

const EVE = {
	...ANN,
	id: 3,
	name: 'Eve',
	role: 'Editor',
};

function serve( { members = [ ADA, ANN ], candidates = [] } = {} ) {
	apiFetch.mockImplementation( ( { path, method = 'GET' } ) => {
		if ( method === 'POST' ) {
			return Promise.resolve( EVE );
		}
		if ( method !== 'GET' ) {
			return Promise.resolve( {} );
		}
		if ( path.startsWith( '/cortext/v1/members/candidates' ) ) {
			return Promise.resolve( { users: candidates } );
		}
		return Promise.resolve( { members, truncated: false } );
	} );
}

function lastDataViewsProps() {
	return DataViews.mock.calls.at( -1 )[ 0 ];
}

beforeEach( () => {
	jest.clearAllMocks();
	serve();
} );

describe( 'MembersPane', () => {
	it( 'asks the server only while the pane shows', async () => {
		const { rerender } = render( <MembersPane isActive={ false } /> );
		expect( apiFetch ).not.toHaveBeenCalled();

		rerender( <MembersPane isActive /> );
		expect( await screen.findByText( 'Ann' ) ).toBeInTheDocument();
	} );

	it( 'lists members and lets only non-administrators be removed', async () => {
		render( <MembersPane isActive /> );
		await screen.findByText( 'Ann' );

		const remove = lastDataViewsProps().actions.find(
			( { id } ) => id === 'remove'
		);
		expect( remove.isEligible( ADA ) ).toBe( false );
		expect( remove.isEligible( ANN ) ).toBe( true );
		expect( screen.getByText( 'You' ) ).toBeInTheDocument();
	} );

	it( 'removes a member', async () => {
		render( <MembersPane isActive /> );
		await screen.findByText( 'Ann' );

		const remove = lastDataViewsProps().actions.find(
			( { id } ) => id === 'remove'
		);
		await act( () => remove.callback( [ ANN ] ) );

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/members/2',
			method: 'DELETE',
		} );
		expect( mockCreateSuccessNotice ).toHaveBeenCalledWith(
			"Ann can't open Cortext anymore.",
			{ type: 'snackbar', id: 'cortext-member-removed' }
		);
		await waitFor( () =>
			expect( screen.queryByText( 'Ann' ) ).not.toBeInTheDocument()
		);
	} );

	it( 'adds someone picked from the site users', async () => {
		serve( { candidates: [ { id: 3, name: 'Eve', role: 'Editor' } ] } );
		render( <MembersPane isActive /> );
		await waitFor( () =>
			expect( ComboboxControl.mock.calls.at( -1 )[ 0 ].options ).toEqual(
				[ { value: '3', label: 'Eve', description: 'Editor' } ]
			)
		);

		await act( () =>
			ComboboxControl.mock.calls.at( -1 )[ 0 ].onChange( '3' )
		);

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/members',
			method: 'POST',
			data: { user_id: 3 },
		} );
		await waitFor( () =>
			expect( mockCreateSuccessNotice ).toHaveBeenCalledWith(
				'Eve can open Cortext now.',
				{ type: 'snackbar', id: 'cortext-member-added' }
			)
		);
		expect( await screen.findByText( 'Eve' ) ).toBeInTheDocument();
	} );

	it( 'says so when the members fail to load', async () => {
		apiFetch.mockRejectedValue( new Error( 'nope' ) );
		render( <MembersPane isActive /> );

		expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
			"Couldn't load the members."
		);
	} );
} );
