import { fireEvent, render, screen } from '@testing-library/react';
import { setSettings, getSettings } from '@wordpress/date';

let mockRecord;

jest.mock( '@wordpress/core-data', () => ( { store: 'core' } ) );
jest.mock( '@wordpress/data', () => ( {
	useSelect: ( mapSelect ) =>
		mapSelect( () => ( { getEntityRecord: () => mockRecord } ) ),
} ) );
jest.mock( '@wordpress/components', () => {
	const { useState } = jest.requireActual( 'react' );
	return {
		Button: ( { label, onClick, isPressed } ) => (
			<button
				type="button"
				aria-label={ label }
				aria-pressed={ isPressed }
				onClick={ onClick }
			/>
		),
		Dropdown: ( { renderToggle, renderContent } ) => {
			const [ isOpen, setIsOpen ] = useState( false );
			return (
				<>
					{ renderToggle( {
						isOpen,
						onToggle: () => setIsOpen( ! isOpen ),
					} ) }
					{ isOpen ? renderContent() : null }
				</>
			);
		},
	};
} );

import DocumentEditedInfo, {
	documentEditedInfo,
} from '../../../src/components/DocumentEditedInfo';

const NOW = new Date( '2026-11-30T12:00:00Z' );
const settings = getSettings();

function setSiteTimeZone( timezone ) {
	setSettings( { ...settings, timezone } );
}

const edited = {
	created_at: '2026-11-03T09:00:00+00:00',
	created_by: 'admin',
	created_by_id: 1,
	modified_at: '2026-11-30T10:00:00+00:00',
	modified_by: 'maria',
	modified_by_id: 2,
};

const untouched = {
	...edited,
	modified_at: '2026-11-03T09:00:05+00:00',
	modified_by: 'admin',
	modified_by_id: 1,
};

beforeEach( () => {
	setSiteTimeZone( { offset: 0, string: 'UTC', abbr: 'UTC' } );
	mockRecord = undefined;
} );

afterAll( () => setSettings( settings ) );

describe( 'documentEditedInfo', () => {
	it( 'has nothing to say without a creation date', () => {
		expect( documentEditedInfo( undefined, NOW ) ).toBeNull();
		expect( documentEditedInfo( { created_at: '' }, NOW ) ).toBeNull();
	} );

	it( 'says who edited it last and who created it', () => {
		const info = documentEditedInfo( edited, NOW );

		expect( info.label ).toBe( 'Edited 2 hours ago by maria' );
		expect( info.edited ).toMatchObject( {
			by: 'maria',
			short: '2 hours ago',
			full: 'November 30, 2026 at 10:00 AM',
		} );
		expect( info.created ).toMatchObject( {
			by: 'admin',
			short: 'Nov 3',
			iso: '2026-11-03T09:00:00.000Z',
		} );
	} );

	it( 'only says when it was created when nobody has edited it since', () => {
		const info = documentEditedInfo( untouched, NOW );

		expect( info.label ).toBe( 'Created Nov 3 by admin' );
		expect( info.edited ).toBeNull();
	} );

	it( 'keeps an edit by someone else on the day the document was created', () => {
		expect(
			documentEditedInfo(
				{ ...edited, modified_at: '2026-11-03T11:00:00+00:00' },
				NOW
			).label
		).toBe( 'Edited Nov 3 by maria' );
	} );

	it( 'switches from relative to a short date after a week', () => {
		const label = ( value ) =>
			documentEditedInfo( { created_at: value }, NOW ).label;

		expect( label( '2026-11-24T12:00:00+00:00' ) ).toBe(
			'Created 6 days ago'
		);
		expect( label( '2026-11-23T12:00:00+00:00' ) ).toBe( 'Created Nov 23' );
		expect( label( '2025-11-23T12:00:00+00:00' ) ).toBe(
			'Created Nov 23, 2025'
		);
	} );

	it( "shows dates on the site's clock", () => {
		const record = { created_at: '2026-11-03T02:00:00+00:00' };

		setSiteTimeZone( {
			offset: -5,
			string: 'America/New_York',
			abbr: 'EST',
		} );
		expect( documentEditedInfo( record, NOW ).label ).toBe(
			'Created Nov 2'
		);

		setSiteTimeZone( { offset: -5, string: '', abbr: '' } );
		expect( documentEditedInfo( record, NOW ).label ).toBe(
			'Created Nov 2'
		);
	} );
} );

describe( 'DocumentEditedInfo', () => {
	beforeEach( () => {
		jest.useFakeTimers().setSystemTime( NOW );
	} );

	afterEach( () => jest.useRealTimers() );

	it( 'renders nothing until the record carries its dates', () => {
		const { container } = render( <DocumentEditedInfo postId={ 5 } /> );

		expect( container ).toBeEmptyDOMElement();
	} );

	it( 'opens who created and last edited the document', () => {
		mockRecord = edited;

		const { container } = render( <DocumentEditedInfo postId={ 5 } /> );
		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Edited 2 hours ago by maria',
			} )
		);

		expect( container.querySelector( 'dl' ) ).toHaveTextContent(
			'Last editedmaria · 2 hours agoCreatedadmin · Nov 3'
		);
	} );

	it( 'says when a document that came with its date was imported', () => {
		mockRecord = {
			...untouched,
			imported_at: '2026-11-30T11:00:00+00:00',
			created_before_import: true,
		};

		const { container } = render( <DocumentEditedInfo postId={ 5 } /> );
		fireEvent.click( screen.getByRole( 'button' ) );

		expect( container.querySelector( 'dl' ) ).toHaveTextContent(
			'Createdadmin · Nov 3Importedan hour ago'
		);
	} );

	it( 'says once when a document without a date was imported', () => {
		mockRecord = {
			...untouched,
			created_at: '2026-11-30T10:59:58+00:00',
			modified_at: '2026-11-30T10:59:58+00:00',
			imported_at: '2026-11-30T11:00:00+00:00',
			created_before_import: false,
		};

		const { container, rerender } = render(
			<DocumentEditedInfo postId={ 5 } />
		);
		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Imported an hour ago by admin',
			} )
		);
		expect( container.querySelector( 'dl' ) ).toHaveTextContent(
			/^Importedadmin · an hour ago$/
		);

		mockRecord = {
			...mockRecord,
			modified_at: '2026-11-30T11:50:00+00:00',
		};
		rerender( <DocumentEditedInfo postId={ 5 } /> );
		expect( container.querySelector( 'dl' ) ).toHaveTextContent(
			/^Last editedadmin · 10 minutes agoImportedadmin · an hour ago$/
		);
	} );

	it( 'lists only the creation when nobody has edited it since', () => {
		mockRecord = untouched;

		const { container } = render( <DocumentEditedInfo postId={ 5 } /> );
		fireEvent.click( screen.getByRole( 'button' ) );

		expect( container.querySelector( 'dl' ) ).toHaveTextContent(
			/^Createdadmin · Nov 3$/
		);
	} );
} );
