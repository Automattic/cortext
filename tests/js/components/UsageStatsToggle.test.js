import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';

import UsageStatsToggle from '../../../src/components/UsageStatsToggle';

const mockCreateErrorNotice = jest.fn();

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

jest.mock( '@wordpress/components', () => ( {
	CheckboxControl: ( { label, checked, onChange } ) => (
		<input
			type="checkbox"
			aria-label={ label }
			checked={ checked }
			onChange={ ( event ) => onChange( event.target.checked ) }
		/>
	),
	ExternalLink: ( { children, href } ) => <a href={ href }>{ children }</a>,
} ) );

jest.mock( '@wordpress/data', () => ( {
	useDispatch: () => ( { createErrorNotice: mockCreateErrorNotice } ),
} ) );

jest.mock( '@wordpress/i18n', () => ( {
	__: ( text ) => text,
} ) );

jest.mock( '@wordpress/notices', () => ( { store: 'core/notices' } ) );

function setSettings( {
	manageCortext = true,
	enabled = false,
	locked = false,
} ) {
	window.cortextSettings = {
		capabilities: { manageCortext },
		usageStats: { enabled, locked },
	};
}

describe( 'UsageStatsToggle', () => {
	afterEach( () => {
		delete window.cortextSettings;
		apiFetch.mockReset();
		mockCreateErrorNotice.mockReset();
	} );

	it( 'shows nothing to people who can’t change it', () => {
		setSettings( { manageCortext: false } );
		const { container } = render( <UsageStatsToggle /> );
		expect( container ).toBeEmptyDOMElement();
	} );

	it( 'shows nothing when the site locked the choice', () => {
		setSettings( { locked: true } );
		const { container } = render( <UsageStatsToggle /> );
		expect( container ).toBeEmptyDOMElement();
	} );

	it( 'saves the choice for the site', async () => {
		setSettings( { enabled: false } );
		apiFetch.mockResolvedValue( { enabled: true, locked: false } );
		render( <UsageStatsToggle /> );

		const checkbox = screen.getByRole( 'checkbox', {
			name: 'Share anonymous usage statistics',
		} );
		expect( checkbox ).not.toBeChecked();
		fireEvent.click( checkbox );

		expect( checkbox ).toBeChecked();
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/usage-stats',
			method: 'PUT',
			data: { enabled: true },
		} );
		expect( window.cortextSettings.usageStats.enabled ).toBe( true );
	} );

	it( 'keeps the tour and the Settings pane in step', () => {
		setSettings( { enabled: false } );
		apiFetch.mockResolvedValue( {} );
		render(
			<>
				<UsageStatsToggle />
				<UsageStatsToggle />
			</>
		);

		const [ tour, pane ] = screen.getAllByRole( 'checkbox' );
		fireEvent.click( tour );

		expect( pane ).toBeChecked();
	} );

	it( 'puts the box back and says so when saving fails', async () => {
		setSettings( { enabled: true } );
		apiFetch.mockRejectedValue( new Error( 'nope' ) );
		render( <UsageStatsToggle /> );

		const checkbox = screen.getByRole( 'checkbox' );
		fireEvent.click( checkbox );

		await waitFor( () => expect( checkbox ).toBeChecked() );
		expect( mockCreateErrorNotice ).toHaveBeenCalled();
		expect( window.cortextSettings.usageStats.enabled ).toBe( true );
	} );
} );
