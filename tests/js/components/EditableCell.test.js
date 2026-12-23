import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from '@wordpress/element';
import { getSettings, setSettings } from '@wordpress/date';

import {
	DateEditor,
	SelectEditor,
	dateOnlyValue,
	default as EditableCell,
	formatDateValue,
	formatDisplay,
	formatNumberValue,
	RowMutationContext,
} from '../../../src/components/EditableCell';

import useTabBetweenValues from '../../../src/hooks/useTabBetweenValues';
import { loadUrlTitle } from '../../../src/utils/urlTitles';

const mockOpenDocument = jest.fn();
const mockSpeak = jest.fn();
jest.mock( '@wordpress/a11y', () => ( {
	speak: ( ...args ) => mockSpeak( ...args ),
} ) );
jest.mock( '../../../src/utils/urlTitles', () => ( {
	...jest.requireActual( '../../../src/utils/urlTitles' ),
	loadUrlTitle: jest.fn(),
} ) );
jest.mock( '../../../src/components/DocumentPeekProvider', () => ( {
	...jest.requireActual( '../../../src/components/DocumentPeekProvider' ),
	useDocumentPeekActions: () => ( {
		openDocument: mockOpenDocument,
		closeDocument: jest.fn(),
		requestMode: jest.fn(),
	} ),
} ) );

// The real editor needs the data stores; these tests check whether the
// cell opens it and what the cell does with its saves.
jest.mock(
	'../../../src/components/relations/RelationEditor',
	() =>
		( { onSave, onCancel } ) => (
			<div data-testid="relation-editor">
				<button type="button" onClick={ () => onSave( [ 5 ] ) }>
					Link document 5
				</button>
				<button type="button" onClick={ onCancel }>
					Close relation picker
				</button>
			</div>
		)
);

// Option buttons stand in for the picker; these tests only check what a
// pick does to the cell.
jest.mock( '../../../src/components/fields/EditOptionsPopover', () => ( {
	...jest.requireActual(
		'../../../src/components/fields/EditOptionsPopover'
	),
	__esModule: true,
	default: ( { initialOptions, onPick } ) => (
		<div>
			{ initialOptions.map( ( option ) => (
				<button
					key={ option.value }
					type="button"
					onClick={ () => onPick( option.value ) }
				>
					{ option.label }
				</button>
			) ) }
		</div>
	),
} ) );

beforeEach( () => {
	delete window.cortextRouter;
	mockOpenDocument.mockReset();
} );

function renderDisplay( value, type, options ) {
	return render( <>{ formatDisplay( value, type, options ) }</> );
}

describe( 'formatDisplay', () => {
	describe( 'empty contract', () => {
		it.each( [ null, undefined, '' ] )(
			'returns the empty string for %p',
			( value ) => {
				expect( formatDisplay( value, 'text' ) ).toBe( '' );
			}
		);
	} );

	describe( 'plain values', () => {
		it( 'joins array values with comma-space', () => {
			expect( formatDisplay( [ 'Alpha', 'Beta' ], 'text' ) ).toBe(
				'Alpha, Beta'
			);
		} );
	} );

	describe( 'phone', () => {
		it( 'links the number for dialing', () => {
			const { container } = render(
				<>{ formatDisplay( '+1 (555) 010-1234', 'phone' ) }</>
			);
			const link = container.querySelector( 'a' );
			expect( link ).toHaveAttribute( 'href', 'tel:+15550101234' );
			expect( link ).toHaveTextContent( '+1 (555) 010-1234' );
		} );

		it( 'shows text without digits as is', () => {
			expect( formatDisplay( 'ask reception', 'phone' ) ).toBe(
				'ask reception'
			);
		} );
	} );

	describe( 'place', () => {
		it( 'links to the spot on OpenStreetMap', () => {
			const { container } = renderDisplay( 'Puerta del Sol', 'place', {
				coords: '40.4168,-3.7038',
			} );
			const link = container.querySelector( 'a' );
			expect( link ).toHaveAttribute(
				'href',
				'https://www.openstreetmap.org/?mlat=40.4168&mlon=-3.7038#map=16/40.4168/-3.7038'
			);
			expect( link ).toHaveAttribute( 'target', '_blank' );
			expect( link ).toHaveTextContent( 'Puerta del Sol' );
		} );

		it( 'links a place picked but not saved yet to its own spot', () => {
			const { container } = renderDisplay(
				{ text: 'Porto', coords: '41.1579,-8.6291' },
				'place',
				{ coords: '40.4168,-3.7038' }
			);
			const link = container.querySelector( 'a' );
			expect( link ).toHaveTextContent( 'Porto' );
			expect( link.getAttribute( 'href' ) ).toContain(
				'mlat=41.1579&mlon=-8.6291'
			);
		} );

		it( 'searches OpenStreetMap for a place without coordinates', () => {
			const { container } = renderDisplay(
				'Calle Mayor 3, Madrid',
				'place'
			);
			expect( container.querySelector( 'a' ) ).toHaveAttribute(
				'href',
				'https://www.openstreetmap.org/search?query=Calle%20Mayor%203%2C%20Madrid'
			);
		} );
	} );

	describe( 'unique_id', () => {
		it( 'adds the prefix before the number', () => {
			expect(
				formatDisplay( 42, 'unique_id', {
					format: { id_prefix: 'TASK' },
				} )
			).toBe( 'TASK-42' );
		} );

		it( 'shows the bare number without a prefix', () => {
			expect( formatDisplay( 7, 'unique_id', { format: {} } ) ).toBe(
				'7'
			);
		} );
	} );

	describe( 'date / datetime', () => {
		it( 'formats date-only values per the chosen locale', () => {
			expect(
				formatDisplay( '2026-04-16', 'date', {
					format: { style: 'us' },
				} )
			).toBe( '04/16/2026' );
			expect(
				formatDisplay( '2026-04-16', 'date', {
					format: { style: 'eu' },
				} )
			).toBe( '16/04/2026' );
		} );

		it( 'omits time when the format toggles it off', () => {
			const out = formatDisplay( '2026-03-15T14:30:00', 'datetime', {
				format: { style: 'us', time: false },
			} );
			expect( out ).toBe( '03/15/2026' );
		} );

		it( 'honors the 24-hour clock toggle', () => {
			const out = formatDisplay( '2026-03-15T14:30:00', 'datetime', {
				format: { style: 'us', time: true, hour12: false },
			} );
			expect( out ).toContain( '14:30' );
		} );

		it( 'formats date ranges from start and end', () => {
			expect(
				formatDisplay( '2026-05-01/2026-05-03', 'date', {
					format: { style: 'us' },
				} )
			).toBe( '05/01/2026 - 05/03/2026' );
			expect(
				formatDisplay(
					'2026-05-01T09:00:00+00:00/2026-05-01T17:00:00+00:00',
					'datetime',
					{ format: { style: 'us', time: false } }
				)
			).toBe( '05/01/2026' );
		} );

		it( 'names the day once for a range within one day', () => {
			expect(
				formatDisplay(
					'2026-05-01T10:00:00+00:00/2026-05-01T11:30:00+00:00',
					'datetime',
					{ format: { style: 'us' } }
				)
			).toBe( '05/01/2026, 10:00 AM - 11:30 AM' );
		} );

		it( 'formats date range rollups from object values', () => {
			expect(
				formatDisplay(
					{ start: '2026-05-01', end: '2026-05-03' },
					'rollup-date-range',
					{
						format: {
							style: 'us',
							rollup_target_type: 'date',
						},
					}
				)
			).toBe( '05/01/2026 - 05/03/2026' );
		} );
	} );

	describe( 'number', () => {
		it( 'falls through to plain string when no format is given', () => {
			expect( formatDisplay( 1234, 'number' ) ).toBe( '1234' );
		} );

		it( 'groups thousands when style is comma', () => {
			expect(
				formatDisplay( 1234567, 'number', {
					format: { style: 'comma' },
				} )
			).toBe( '1,234,567' );
		} );

		it( 'renders percent style by multiplying by 100', () => {
			expect(
				formatDisplay( 0.5, 'number', {
					format: { style: 'percent', decimals: 0 },
				} )
			).toBe( '50%' );
		} );

		it( 'applies decimal places', () => {
			expect(
				formatDisplay( 1.2, 'number', {
					format: { style: 'plain', decimals: 3 },
				} )
			).toBe( '1.200' );
		} );

		it( 'renders currency with the chosen ISO code', () => {
			const out = formatNumberValue( 9.95, {
				style: 'currency',
				currency: 'EUR',
				decimals: 2,
			} );
			expect( out ).toMatch( /9[.,]95/ );
			expect( out ).toMatch( /€|EUR/ );
		} );

		it( 'falls back to String for non-numeric input', () => {
			expect( formatNumberValue( 'n/a', { style: 'comma' } ) ).toBe(
				'n/a'
			);
		} );

		it( 'preserves natural precision when no decimals are configured', () => {
			// Existing fields and freshly-saved formats both omit
			// `decimals`. The renderer must not force-truncate them — Intl
			// keeps up to 3 fraction digits by default for plain output,
			// which matches what users expect from "no format set".
			expect( formatDisplay( 1.25, 'number' ) ).toBe( '1.25' );
			expect(
				formatDisplay( 1.25, 'number', {
					format: { style: 'plain' },
				} )
			).toBe( '1.25' );
			expect(
				formatDisplay( 1234.5, 'number', {
					format: { style: 'comma' },
				} )
			).toBe( '1,234.5' );
		} );

		it( 'rounds to the explicit decimals when 0 is picked', () => {
			expect(
				formatDisplay( 1.25, 'number', {
					format: { style: 'plain', decimals: 0 },
				} )
			).toBe( '1' );
		} );

		it( 'follows the WordPress site locale for separators', () => {
			// `@wordpress/date` defaults the locale to 'en' under jest, so
			// the comma case still produces `1,234,567`. If the wiring
			// ever drops back to `undefined`, this still passes in en-US
			// runtimes; the explicit getSettings() check is what catches
			// the regression.
			const { getSettings } = require( '@wordpress/date' );
			expect( getSettings().l10n.locale ).toBe( 'en' );
			expect( formatNumberValue( 1234567, { style: 'comma' } ) ).toBe(
				'1,234,567'
			);
		} );

		it( 'renders a bar visual when display is "bar"', () => {
			const { container } = renderDisplay( 0.4, 'number', {
				format: { style: 'percent', display: 'bar' },
			} );
			const fill = container.querySelector( '.cortext-cell-bar__fill' );
			expect( fill ).not.toBeNull();
			expect( fill.style.width ).toBe( '40%' );
			expect(
				container.querySelector( '.cortext-cell-bar__label' )
					.textContent
			).toBe( '40%' );
		} );

		it( 'renders a ring visual when display is "ring"', () => {
			const { container } = renderDisplay( 25, 'number', {
				format: { style: 'plain', display: 'ring' },
			} );
			expect(
				container.querySelector( '.cortext-cell-ring__svg' )
			).not.toBeNull();
			expect(
				container.querySelector( '.cortext-cell-ring__label' )
					.textContent
			).toBe( '25' );
		} );

		it( 'clamps bar fill to the 0..1 range', () => {
			const { container } = renderDisplay( 250, 'number', {
				format: { style: 'plain', display: 'bar' },
			} );
			expect(
				container.querySelector( '.cortext-cell-bar__fill' ).style.width
			).toBe( '100%' );
		} );

		it( 'divides by the configured max for non-percent fills', () => {
			// The motivating case: 1966 GBP out of 2000 should peg the
			// bar near full instead of 100% (which 1966/100 → clamp would
			// produce).
			const { container } = renderDisplay( 1966, 'number', {
				format: {
					style: 'currency',
					currency: 'GBP',
					display: 'bar',
					divideBy: 2000,
				},
			} );
			expect(
				container.querySelector( '.cortext-cell-bar__fill' ).style.width
			).toBe( '98.3%' );
		} );

		it( 'hides the bar label when showNumber is false', () => {
			const { container } = renderDisplay( 0.4, 'number', {
				format: {
					style: 'percent',
					display: 'bar',
					showNumber: false,
				},
			} );
			expect(
				container.querySelector( '.cortext-cell-bar__label' )
			).toBeNull();
			expect(
				container.querySelector( '.cortext-cell-bar__fill' )
			).not.toBeNull();
		} );

		it( 'applies the chosen palette color to the bar fill', () => {
			const { container } = renderDisplay( 0.5, 'number', {
				format: {
					style: 'percent',
					display: 'bar',
					color: 'green',
				},
			} );
			expect(
				container.querySelector( '.cortext-cell-bar__fill' ).style
					.background
			).toBe( 'rgb(15, 123, 108)' );
		} );
	} );

	describe( 'formatDateValue helper', () => {
		it( 'parses datetime strings and renders without time when toggled off', () => {
			expect(
				formatDateValue( '2026-03-15T14:30:00', 'datetime', {
					style: 'eu',
					time: false,
				} )
			).toBe( '15/03/2026' );
		} );

		it( 'returns String(value) for unparseable input', () => {
			expect( formatDateValue( 'nope', 'datetime', null ) ).toBe(
				'nope'
			);
			// moment warns once when it falls back to `Date` parsing.
			expect( console ).toHaveWarned();
		} );

		describe( 'in the site time zone', () => {
			const defaultSettings = getSettings();
			const format = { style: 'eu', hour12: false };

			function setTimezone( timezone ) {
				setSettings( {
					...defaultSettings,
					timezone: { ...defaultSettings.timezone, ...timezone },
				} );
			}

			afterEach( () => setSettings( defaultSettings ) );

			it( 'shows a UTC moment on the site clock', () => {
				setTimezone( { string: 'Europe/Madrid', offset: 2 } );
				expect(
					formatDateValue(
						'2026-06-02T09:00:00+00:00',
						'datetime',
						format
					)
				).toBe( '02/06/2026, 11:00' );
				expect(
					formatDateValue(
						'2026-01-15T10:00:00+00:00',
						'datetime',
						format
					)
				).toBe( '15/01/2026, 11:00' );
			} );

			it( 'reads a time without an offset on the site clock', () => {
				setTimezone( { string: 'Europe/Madrid', offset: 2 } );
				expect(
					formatDateValue( '2026-06-02T11:00:00', 'datetime', format )
				).toBe( '02/06/2026, 11:00' );
			} );

			it( 'uses the site day when the time is hidden', () => {
				setTimezone( { string: 'Europe/Madrid', offset: 2 } );
				expect(
					formatDateValue( '2026-06-01T23:30:00+00:00', 'datetime', {
						style: 'eu',
						time: false,
					} )
				).toBe( '02/06/2026' );
			} );

			it( 'handles sites set to a plain UTC offset', () => {
				setTimezone( { string: '', offset: 5.5 } );
				expect(
					formatDateValue(
						'2026-06-02T09:00:00+00:00',
						'datetime',
						format
					)
				).toBe( '02/06/2026, 14:30' );

				// WordPress can send the offset as a string.
				setTimezone( { string: '', offset: '-3' } );
				expect(
					formatDateValue(
						'2026-06-02T09:00:00+00:00',
						'datetime',
						format
					)
				).toBe( '02/06/2026, 06:00' );
			} );
		} );
	} );

	describe( 'url', () => {
		it( 'renders an http URL as an anchor opening in a new tab', () => {
			renderDisplay( 'https://example.com/path', 'url' );
			const anchor = screen.getByRole( 'link', {
				name: 'https://example.com/path',
			} );
			expect( anchor ).toHaveAttribute(
				'href',
				'https://example.com/path'
			);
			expect( anchor ).toHaveAttribute( 'target', '_blank' );
			expect( anchor ).toHaveAttribute( 'rel', 'noopener noreferrer' );
		} );

		it( 'falls back to plain text for non-http values', () => {
			expect( formatDisplay( 'mailto:foo@example.com', 'url' ) ).toBe(
				'mailto:foo@example.com'
			);
			expect( formatDisplay( '/relative', 'url' ) ).toBe( '/relative' );
		} );
	} );

	describe( 'checkbox', () => {
		it( 'renders an icon for truthy values', () => {
			const { container } = renderDisplay( true, 'checkbox' );
			expect( container.querySelector( 'svg' ) ).not.toBeNull();
		} );

		it( 'returns the empty string for false', () => {
			expect( formatDisplay( false, 'checkbox' ) ).toBe( '' );
		} );
	} );

	describe( 'select', () => {
		it( 'renders a chip with a palette modifier when an option color is set', () => {
			const elements = [
				{ value: 'open', label: 'Open', color: 'blue' },
			];
			renderDisplay( 'open', 'select', { elements } );
			const chip = screen.getByText( 'Open' ).closest( '.cortext-chip' );
			expect( chip ).toHaveClass( 'cortext-chip--blue' );
			expect( chip ).not.toHaveClass( 'cortext-chip--neutral' );
		} );

		it( 'normalizes non-palette stored colors (e.g. legacy hex) into a palette modifier', () => {
			// Hex from old seeds and imported data never themed under
			// dark mode because raw colors don't follow the CSS-variable
			// palette. `resolveDisplayColor` rounds them to a hashed
			// palette name so chips re-skin alongside the rest of the UI.
			renderDisplay( 'open', 'select', {
				elements: [
					{ value: 'open', label: 'Open', color: '#000000' },
				],
			} );
			const chip = screen.getByText( 'Open' ).closest( '.cortext-chip' );
			expect( chip.className ).toMatch( /cortext-chip--/ );
			expect( chip ).not.toHaveClass( 'cortext-chip--neutral' );
		} );

		it( 'derives a stable palette color when the option has no stored color', () => {
			const elements = [ { value: 'open', label: 'Open' } ];
			renderDisplay( 'open', 'select', { elements } );
			const chip = screen.getByText( 'Open' ).closest( '.cortext-chip' );
			// Hash-based fallback in `resolveDisplayColor` — assert the
			// chip lands on a palette modifier (any of them) so legacy
			// options without `color` still render colored.
			expect( chip.className ).toMatch( /cortext-chip--/ );
			expect( chip ).not.toHaveClass( 'cortext-chip--neutral' );
		} );

		it( 'renders the explicit default color as a neutral chip', () => {
			const elements = [
				{ value: 'open', label: 'Open', color: 'default' },
			];
			renderDisplay( 'open', 'select', { elements } );
			expect(
				screen.getByText( 'Open' ).closest( '.cortext-chip' )
			).toHaveClass( 'cortext-chip--neutral' );
		} );

		it( 'renders a chip labeled with the raw value when not in elements', () => {
			renderDisplay( 'orphan', 'select', { elements: [] } );
			expect(
				screen.getByText( 'orphan' ).closest( '.cortext-chip' )
			).toHaveClass( 'cortext-chip' );
		} );
	} );

	describe( 'person', () => {
		it( 'shows each person with their avatar', () => {
			renderDisplay(
				[
					{
						id: 1,
						name: 'Ana Ruiz',
						avatar: 'https://example.test/a.png',
					},
					{ id: 2, name: 'Bo Chen', avatar: '' },
				],
				'person'
			);
			expect( screen.getByText( 'Ana Ruiz' ) ).toBeInTheDocument();
			expect( screen.getByText( 'Bo Chen' ) ).toBeInTheDocument();
			expect(
				document.querySelector( 'img.cortext-person-chip__avatar' )
			).toHaveAttribute( 'src', 'https://example.test/a.png' );
		} );

		it( 'shows a guest with their initials and no avatar', () => {
			renderDisplay(
				[ { id: 0, guest: true, name: 'Rosa Ortega', avatar: '' } ],
				'person'
			);
			expect( screen.getByText( 'Rosa Ortega' ) ).toBeInTheDocument();
			expect( screen.getByText( 'RO' ) ).toBeInTheDocument();
			expect( document.querySelector( 'img' ) ).toBeNull();
		} );

		it( 'returns the empty string for nobody or raw IDs', () => {
			expect( formatDisplay( [], 'person' ) ).toBe( '' );
			expect( formatDisplay( [ 1, 2 ], 'person' ) ).toBe( '' );
		} );
	} );

	describe( 'files', () => {
		const files = [
			{
				id: 1,
				url: 'https://example.test/a.jpg',
				thumbnail: 'https://example.test/a-150x150.jpg',
				filename: 'a.jpg',
			},
			{
				id: 2,
				url: 'https://example.test/b.pdf',
				thumbnail: '',
				filename: 'b.pdf',
			},
			{ id: 3, url: 'https://example.test/c.png', filename: 'c.png' },
			{ id: 4, url: 'https://example.test/d.png', filename: 'd.png' },
		];

		it( 'shows thumbnails, filenames and a count for the rest', () => {
			renderDisplay( files, 'files' );
			expect(
				screen.getByRole( 'img', { name: 'a.jpg' } )
			).toHaveAttribute( 'src', 'https://example.test/a-150x150.jpg' );
			expect( screen.getByText( 'b.pdf' ) ).toBeInTheDocument();
			expect( screen.getByText( '+1' ) ).toBeInTheDocument();
			expect( screen.queryByRole( 'link' ) ).not.toBeInTheDocument();
		} );

		it( 'links each file when linkFiles is set', () => {
			renderDisplay( files.slice( 0, 1 ), 'files', { linkFiles: true } );
			expect( screen.getByRole( 'link' ) ).toHaveAttribute(
				'href',
				'https://example.test/a.jpg'
			);
		} );

		it( 'returns the empty string for no files or raw IDs', () => {
			expect( formatDisplay( [], 'files' ) ).toBe( '' );
			expect( formatDisplay( [ 1, 2 ], 'files' ) ).toBe( '' );
		} );
	} );

	describe( 'multiselect', () => {
		it( 'renders one chip per value, each colored from its option', () => {
			const elements = [
				{ value: 'a', label: 'A', color: '#ffe2dd' },
				{ value: 'b', label: 'B', color: '#ddebf1' },
			];
			renderDisplay( [ 'a', 'b' ], 'multiselect', { elements } );
			expect(
				screen.getByText( 'A' ).closest( '.cortext-chip' )
			).toHaveClass( 'cortext-chip' );
			expect(
				screen.getByText( 'B' ).closest( '.cortext-chip' )
			).toHaveClass( 'cortext-chip' );
			expect(
				screen
					.getByText( 'A' )
					.closest( '.cortext-chip' )
					.style.getPropertyValue( '--cortext-chip-bg' )
			).not.toBe( '' );
		} );

		it( 'returns the empty string for an empty array', () => {
			expect( formatDisplay( [], 'multiselect', { elements: [] } ) ).toBe(
				''
			);
		} );

		it( 'splits a delimited string when it is not a known option yet', () => {
			const elements = [
				{ value: 'CD', label: 'CD' },
				{ value: 'LP', label: 'LP' },
				{ value: 'Record', label: 'Record' },
			];
			renderDisplay( 'CD, LP, Record', 'multiselect', { elements } );
			expect(
				screen.getByText( 'CD' ).closest( '.cortext-chip' )
			).toHaveClass( 'cortext-chip' );
			expect(
				screen.getByText( 'LP' ).closest( '.cortext-chip' )
			).toHaveClass( 'cortext-chip' );
			expect(
				screen.getByText( 'Record' ).closest( '.cortext-chip' )
			).toHaveClass( 'cortext-chip' );
		} );

		it( 'preserves a known option that contains commas', () => {
			const elements = [ { value: 'ACME, Inc.', label: 'ACME, Inc.' } ];
			renderDisplay( 'ACME, Inc.', 'multiselect', { elements } );
			expect(
				screen.getByText( 'ACME, Inc.' ).closest( '.cortext-chip' )
			).toHaveClass( 'cortext-chip' );
		} );
	} );

	describe( 'select post-conversion transient', () => {
		it( 'renders the first split-token when the value is not a known option', () => {
			const elements = [ { value: 'CD', label: 'CD' } ];
			renderDisplay( 'CD, LP, Record', 'select', { elements } );
			expect(
				screen.getByText( 'CD' ).closest( '.cortext-chip' )
			).toHaveClass( 'cortext-chip' );
			expect( screen.queryByText( 'LP' ) ).toBeNull();
		} );
	} );

	describe( 'relation', () => {
		it( 'returns the empty string when no relation references are present', () => {
			expect( formatDisplay( [], 'relation' ) ).toBe( '' );
			expect( formatDisplay( [ null ], 'relation' ) ).toBe( '' );
			expect( formatDisplay( { id: 0 }, 'relation' ) ).toBe( '' );
		} );
	} );
} );

describe( 'dateOnlyValue', () => {
	it( 'preserves date-only storage when date editors emit datetimes', () => {
		expect( dateOnlyValue( '2026-04-16T14:30:00' ) ).toBe( '2026-04-16' );
		expect( dateOnlyValue( '2026-04-16' ) ).toBe( '2026-04-16' );
	} );
} );
describe( 'EditableCell option overrides', () => {
	it( 'uses live option overrides for chip display without remapping fields', () => {
		render(
			<RowMutationContext.Provider
				value={ {
					optionOverrides: {
						'field-7': [
							{ value: 'high', label: 'High', color: 'red' },
						],
					},
				} }
			>
				<EditableCell
					item={ { id: 1, meta: { 'field-7': 'high' } } }
					fieldId="field-7"
					fieldType="select"
					elements={ [
						{ value: 'high', label: 'High', color: 'orange' },
					] }
					label="Priority"
					readOnly
				/>
			</RowMutationContext.Provider>
		);

		expect(
			screen.getByText( 'High' ).closest( '.cortext-chip' )
		).toHaveClass( 'cortext-chip--red' );
	} );

	function renderUrlCell() {
		return render(
			<RowMutationContext.Provider
				value={ {
					saveRowField: jest.fn(),
					canEditCells: true,
				} }
			>
				<EditableCell
					item={ {
						id: 1,
						meta: { website: 'https://example.com/path' },
					} }
					fieldId="website"
					fieldType="url"
					label="Website"
				/>
			</RowMutationContext.Provider>
		);
	}

	it( 'follows a displayed link instead of editing', () => {
		renderUrlCell();

		const link = screen.getByRole( 'link', {
			name: 'https://example.com/path',
		} );
		// fireEvent returns false when a handler called preventDefault.
		expect( fireEvent.click( link ) ).toBe( true );
		expect( fireEvent.keyDown( link, { key: 'Enter' } ) ).toBe( true );

		expect(
			screen.queryByRole( 'textbox', { name: 'Website' } )
		).toBeNull();
	} );

	it.each( [
		[ 'click', ( shell ) => fireEvent.click( shell ) ],
		[ 'Enter', ( shell ) => fireEvent.keyDown( shell, { key: 'Enter' } ) ],
	] )( 'starts editing on %s outside the link', ( _, activate ) => {
		renderUrlCell();

		activate( screen.getByRole( 'button', { name: 'Website' } ) );

		expect(
			screen.getByRole( 'textbox', { name: 'Website' } )
		).toHaveValue( 'https://example.com/path' );
	} );

	it( 'shows a link by its title, and the address while editing', () => {
		render(
			<RowMutationContext.Provider
				value={ { saveRowField: jest.fn(), canEditCells: true } }
			>
				<EditableCell
					item={ {
						id: 1,
						meta: {
							'field-7': 'https://example.com/path',
							'url-title-7': {
								url: 'https://example.com/path',
								title: 'A page',
							},
						},
					} }
					fieldId="field-7"
					fieldType="url"
					format={ { full_address: false } }
					label="Website"
				/>
			</RowMutationContext.Provider>
		);

		expect(
			screen.getByRole( 'link', { name: 'A page' } )
		).toHaveAttribute( 'title', 'https://example.com/path' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Website' } ) );
		expect(
			screen.getByRole( 'textbox', { name: 'Website' } )
		).toHaveValue( 'https://example.com/path' );
	} );

	it( 'reads the title of a link only once a new address is saved', async () => {
		loadUrlTitle.mockClear();
		const saveRowField = jest.fn().mockResolvedValue( {} );
		render(
			<RowMutationContext.Provider
				value={ { saveRowField, canEditCells: true } }
			>
				<EditableCell
					item={ {
						id: 1,
						meta: { 'field-7': 'https://example.com/path' },
					} }
					fieldId="field-7"
					fieldType="url"
					format={ { full_address: false } }
					label="Website"
				/>
			</RowMutationContext.Provider>
		);
		const openAndPressEnter = async ( value ) => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Website' } )
			);
			const input = screen.getByRole( 'textbox', { name: 'Website' } );
			fireEvent.change( input, { target: { value } } );
			await act( async () =>
				fireEvent.keyDown( input, { key: 'Enter' } )
			);
		};

		// Seeing it, or saving it as it was, reads nothing.
		expect(
			screen.getByRole( 'link', { name: 'example.com/path' } )
		).toBeInTheDocument();
		await openAndPressEnter( 'https://example.com/path' );
		await openAndPressEnter( 'not a link' );
		expect( loadUrlTitle ).not.toHaveBeenCalled();

		await openAndPressEnter( 'https://example.com/other' );
		expect( loadUrlTitle ).toHaveBeenCalledTimes( 1 );
		expect( loadUrlTitle ).toHaveBeenCalledWith( 1, 'field-7' );
	} );

	function renderRelationCell( refs ) {
		return render(
			<RowMutationContext.Provider
				value={ {
					saveRowField: jest.fn(),
					canEditCells: true,
				} }
			>
				<EditableCell
					item={ { id: 1, meta: { author: refs } } }
					fieldId="author"
					fieldType="relation"
					label="Author"
				/>
			</RowMutationContext.Provider>
		);
	}

	const ref = ( id, title ) => ( {
		id,
		slug: title.toLowerCase().replace( / /g, '-' ),
		title: { raw: title },
		collectionId: 7,
	} );

	it( 'opens a related document from its chip instead of editing', () => {
		renderRelationCell( [ ref( 12, 'Ada Lovelace' ) ] );

		fireEvent.click( screen.getByRole( 'link', { name: 'Ada Lovelace' } ) );

		expect( mockOpenDocument ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 12, collectionId: 7 } )
		);
		expect( screen.queryByTestId( 'relation-editor' ) ).toBeNull();
	} );

	it( 'starts editing from the hidden relations counter', () => {
		renderRelationCell( [
			ref( 12, 'Ada Lovelace' ),
			ref( 13, 'Grace Hopper' ),
			ref( 14, 'Alan Turing' ),
		] );

		fireEvent.click( screen.getByLabelText( '1 more relation' ) );

		expect( mockOpenDocument ).not.toHaveBeenCalled();
		expect( screen.getByTestId( 'relation-editor' ) ).toBeInTheDocument();
	} );
} );

describe( 'EditableCell on a locked row', () => {
	const lockedItem = ( meta ) => ( {
		id: 1,
		status: 'publish',
		cortext_frozen: { frozen_at: '2026-11-19T10:00:00' },
		meta,
	} );

	function renderLocked( props ) {
		return render(
			<RowMutationContext.Provider
				value={ { saveRowField: jest.fn(), canEditCells: true } }
			>
				<EditableCell { ...props } />
			</RowMutationContext.Provider>
		);
	}

	it( 'keeps the editable shell box without the edit affordance', () => {
		const { container } = renderLocked( {
			item: lockedItem( { notes: 'Hello' } ),
			fieldId: 'notes',
			fieldType: 'text',
			label: 'Notes',
		} );

		const shell = container.querySelector(
			'.cortext-editable-cell__shell'
		);
		expect( shell ).toHaveClass( 'cortext-editable-cell__shell--readonly' );
		expect( shell ).not.toHaveAttribute( 'role' );
		expect( shell ).toHaveTextContent( 'Hello' );
		expect(
			container.querySelector( '.cortext-cell-readonly' )
		).toBeNull();

		fireEvent.click( screen.getByText( 'Hello' ) );
		expect( screen.queryByRole( 'textbox' ) ).toBeNull();
	} );

	it( 'renders checkboxes as disabled controls', () => {
		renderLocked( {
			item: lockedItem( { done: true } ),
			fieldId: 'done',
			fieldType: 'checkbox',
			label: 'Done',
		} );

		const checkbox = screen.getByRole( 'checkbox', { name: 'Done' } );
		expect( checkbox ).toBeChecked();
		expect( checkbox ).toBeDisabled();
	} );

	it( 'keeps read-only fields on the plain read-only display', () => {
		const { container } = renderLocked( {
			item: lockedItem( { total: '3' } ),
			fieldId: 'total',
			fieldType: 'text',
			label: 'Total',
			readOnly: true,
		} );

		expect(
			container.querySelector( '.cortext-cell-readonly' )
		).toHaveTextContent( '3' );
	} );
} );

describe( 'DateEditor', () => {
	const originalResizeObserver = window.ResizeObserver;
	beforeAll( () => {
		// The time field's AM/PM switch measures itself; jsdom has no observer.
		window.ResizeObserver = class {
			observe() {}
			unobserve() {}
			disconnect() {}
		};
	} );
	afterAll( () => {
		window.ResizeObserver = originalResizeObserver;
	} );

	const renderEditor = ( value, type = 'date', format ) => {
		const onCommit = jest.fn( async () => true );
		render(
			<DateEditor
				value={ value }
				type={ type }
				format={ format }
				onCommit={ onCommit }
				onCancel={ () => {} }
				label="When"
			/>
		);
		return onCommit;
	};
	const day = ( name ) => screen.getByRole( 'button', { name } );
	const click = ( element ) =>
		act( async () => {
			fireEvent.click( element );
		} );

	it( 'keeps single dates a single pick, without a time', async () => {
		const onCommit = renderEditor( '2026-05-01' );

		expect(
			screen.getByRole( 'checkbox', { name: 'End date' } )
		).not.toBeChecked();
		expect( screen.queryByText( 'Time' ) ).toBeNull();
		await click( day( /May 10/ ) );
		expect( onCommit ).toHaveBeenCalledWith( '2026-05-10', {
			keepOpen: false,
		} );
	} );

	it( 'adds the end to a date with one click once End date is on', async () => {
		const onCommit = renderEditor( '2026-05-01' );

		await click( screen.getByRole( 'checkbox', { name: 'End date' } ) );
		expect( onCommit ).not.toHaveBeenCalled();
		await click( day( /May 10/ ) );
		expect( onCommit ).toHaveBeenLastCalledWith( '2026-05-01/2026-05-10', {
			keepOpen: true,
		} );
	} );

	it( 'picks a range with two clicks on an empty date', async () => {
		const saved = [];
		// Keeps the value like a cell does, so the second click sees the first.
		function Cell() {
			const [ value, setValue ] = useState( '' );
			return (
				<DateEditor
					value={ value }
					type="date"
					onCommit={ async ( next ) => {
						saved.push( next );
						setValue( next );
						return true;
					} }
					onCancel={ () => {} }
					label="When"
				/>
			);
		}
		render( <Cell /> );

		await click( screen.getByRole( 'checkbox', { name: 'End date' } ) );
		await click( day( / 4, \d{4}$/ ) );
		await click( day( / 10, \d{4}$/ ) );
		expect( saved[ saved.length - 1 ] ).toMatch(
			/^\d{4}-\d{2}-04\/\d{4}-\d{2}-10$/
		);
	} );

	it( 'starts a new range on the first click inside a saved one', async () => {
		const onCommit = renderEditor( '2026-05-01/2026-05-20' );

		expect(
			screen.getByRole( 'checkbox', { name: 'End date' } )
		).toBeChecked();
		await click( day( /May 8/ ) );
		await click( day( /May 12/ ) );
		expect( onCommit ).toHaveBeenLastCalledWith( '2026-05-08/2026-05-12', {
			keepOpen: true,
		} );
	} );

	it( 'drops the end when End date is turned off', async () => {
		const onCommit = renderEditor( '2026-05-01/2026-05-03' );

		await click( screen.getByRole( 'checkbox', { name: 'End date' } ) );
		expect( onCommit ).toHaveBeenCalledWith( '2026-05-01', {
			keepOpen: true,
		} );
	} );

	it( 'shows the time of an empty datetime and uses it for the day picked', async () => {
		const onCommit = renderEditor( '', 'datetime', { hour12: false } );

		const hours = screen.getByRole( 'spinbutton', { name: 'Hours' } );
		const minutes = screen.getByRole( 'spinbutton', { name: 'Minutes' } );
		fireEvent.change( hours, { target: { value: '07' } } );
		fireEvent.blur( hours );
		fireEvent.change( minutes, { target: { value: '15' } } );
		fireEvent.blur( minutes );
		expect( onCommit ).not.toHaveBeenCalled();

		await click( screen.getAllByRole( 'button', { name: /10/ } )[ 0 ] );
		expect( onCommit ).toHaveBeenCalledWith(
			expect.stringMatching( /^\d{4}-\d{2}-10T07:15:00$/ ),
			{ keepOpen: true }
		);
	} );

	it( 'shows the end time as soon as End date is on and uses it for the end', async () => {
		const onCommit = renderEditor(
			'2026-05-01T09:30:00+00:00',
			'datetime',
			{ hour12: false }
		);

		await click( screen.getByRole( 'checkbox', { name: 'End date' } ) );
		const endTime = screen.getByRole( 'group', { name: 'End time' } );
		const hours = within( endTime ).getByRole( 'spinbutton', {
			name: 'Hours',
		} );
		fireEvent.change( hours, { target: { value: '11' } } );
		fireEvent.blur( hours );
		expect( onCommit ).not.toHaveBeenCalled();

		await click( day( /May 3, 2026$/ ) );
		expect( onCommit ).toHaveBeenLastCalledWith(
			'2026-05-01T09:30:00/2026-05-03T11:30:00',
			{ keepOpen: true }
		);
	} );

	it( 'cancels once when its own trigger closes it', async () => {
		const onCancel = jest.fn();
		render(
			<DateEditor
				value="2026-05-01"
				type="date"
				onCommit={ jest.fn() }
				onCancel={ onCancel }
				label="When"
			/>
		);

		await click( screen.getByRole( 'button', { name: 'When' } ) );

		expect( onCancel ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'cancels once when Escape closes it', async () => {
		const onCancel = jest.fn();
		render(
			<DateEditor
				value="2026-05-01"
				type="date"
				onCommit={ jest.fn() }
				onCancel={ onCancel }
				label="When"
			/>
		);

		await act( async () => {
			fireEvent.keyDown( day( /May 1, 2026, selected/ ), {
				key: 'Escape',
			} );
		} );

		expect( onCancel ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'saves datetimes on the site clock and keeps their time', async () => {
		const onCommit = renderEditor(
			'2026-05-01T09:30:00+00:00',
			'datetime'
		);

		expect( screen.getByText( 'Time' ) ).toBeInTheDocument();
		await click( day( /May 10/ ) );
		expect( onCommit ).toHaveBeenCalledWith( '2026-05-10T09:30:00', {
			keepOpen: true,
		} );
	} );
} );

describe( 'EditableCell checkbox save error', () => {
	async function renderFailingCheckbox( renderOptions ) {
		const saveRowField = jest
			.fn()
			.mockRejectedValue( new Error( 'Could not save.' ) );
		const view = render(
			<RowMutationContext.Provider
				value={ { saveRowField, canEditCells: true } }
			>
				<EditableCell
					item={ { id: 1, meta: { done: false } } }
					fieldId="done"
					fieldType="checkbox"
					label="Done"
				/>
			</RowMutationContext.Provider>,
			renderOptions
		);
		const checkbox = within( view.container ).getByRole( 'checkbox', {
			name: 'Done',
		} );
		await act( async () => {
			fireEvent.click( checkbox );
		} );
		await screen.findByText( 'Could not save.', {
			selector: '.components-notice__content',
		} );
		return checkbox;
	}

	const errorText = () =>
		screen.queryByText( 'Could not save.', {
			selector: '.components-notice__content',
		} );

	it( 'keeps the error while the pointer stays on the checkbox', async () => {
		const checkbox = await renderFailingCheckbox();

		fireEvent.pointerDown( checkbox );

		expect( errorText() ).not.toBeNull();
	} );

	it( 'clears the error on a pointer down outside the checkbox', async () => {
		await renderFailingCheckbox();

		act( () => {
			fireEvent.pointerDown( document.body );
		} );

		expect( errorText() ).toBeNull();
	} );

	it( 'keeps the error when its message is clicked', async () => {
		await renderFailingCheckbox();

		fireEvent.pointerDown(
			screen.getByText( 'Could not save.', {
				selector: '.components-notice__content',
			} )
		);

		expect( errorText() ).not.toBeNull();
	} );

	it( 'clears the error on a click outside the editor canvas', async () => {
		// The canvas is an iframe; the rest of the screen is its parent.
		const iframe = document.createElement( 'iframe' );
		document.body.appendChild( iframe );
		try {
			const container = iframe.contentDocument.body.appendChild(
				iframe.contentDocument.createElement( 'div' )
			);
			await renderFailingCheckbox( { container } );

			fireEvent.pointerDown( document.body );

			expect( errorText() ).toBeNull();
		} finally {
			iframe.remove();
		}
	} );

	it( 'clears the error on Escape', async () => {
		await renderFailingCheckbox();

		act( () => {
			fireEvent.keyDown( document, { key: 'Escape' } );
		} );

		expect( errorText() ).toBeNull();
	} );
} );

describe( 'EditableCell text editor', () => {
	it( 'keeps editing through the Enter that accepts an IME conversion', async () => {
		const saveRowField = jest.fn().mockResolvedValue( {} );
		render(
			<RowMutationContext.Provider
				value={ { saveRowField, canEditCells: true } }
			>
				<EditableCell
					item={ { id: 1, meta: { name: '' } } }
					fieldId="name"
					fieldType="text"
					label="Name"
				/>
			</RowMutationContext.Provider>
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Name' } ) );
		const input = screen.getByRole( 'textbox', { name: 'Name' } );
		fireEvent.change( input, { target: { value: 'nihongo' } } );

		await act( async () => {
			fireEvent.keyDown( input, { key: 'Enter', isComposing: true } );
			fireEvent.keyDown( input, { key: 'Enter', keyCode: 229 } );
		} );
		expect( saveRowField ).not.toHaveBeenCalled();

		fireEvent.change( input, { target: { value: '日本語' } } );
		await act( async () => {
			fireEvent.keyDown( input, { key: 'Enter' } );
		} );
		expect( saveRowField ).toHaveBeenCalledWith( 1, 'name', '日本語' );
	} );

	function renderTextCell(
		saveRowField = jest.fn().mockResolvedValue( {} ),
		layoutType = 'table'
	) {
		render(
			<RowMutationContext.Provider
				value={ { saveRowField, canEditCells: true, layoutType } }
			>
				<EditableCell
					item={ { id: 1, meta: { name: 'Ada' } } }
					fieldId="name"
					fieldType="text"
					label="Name"
				/>
			</RowMutationContext.Provider>
		);
		return saveRowField;
	}

	it( 'describes the cell with its value, so screen readers read both', () => {
		renderTextCell();
		expect(
			screen.getByRole( 'button', { name: 'Name' } )
		).toHaveAccessibleDescription( 'Ada' );
	} );

	it( 'puts focus back on the cell when Escape cancels the edit', () => {
		mockSpeak.mockClear();
		const saveRowField = renderTextCell();
		const shell = screen.getByRole( 'button', { name: 'Name' } );
		shell.focus();
		fireEvent.keyDown( shell, { key: 'Enter' } );
		expect( mockSpeak ).toHaveBeenCalledWith( 'Editing Name.' );

		const input = screen.getByRole( 'textbox', { name: 'Name' } );
		input.focus();
		fireEvent.change( input, { target: { value: 'Grace' } } );
		fireEvent.keyDown( input, { key: 'Escape' } );

		expect( saveRowField ).not.toHaveBeenCalled();
		expect( screen.getByRole( 'button', { name: 'Name' } ) ).toHaveFocus();
		expect( mockSpeak ).toHaveBeenCalledWith( 'Edit cancelled.' );
	} );

	it( 'puts focus back on the cell once Enter saves', async () => {
		mockSpeak.mockClear();
		const saveRowField = renderTextCell();
		fireEvent.click( screen.getByRole( 'button', { name: 'Name' } ) );
		const input = screen.getByRole( 'textbox', { name: 'Name' } );
		input.focus();
		fireEvent.change( input, { target: { value: 'Grace' } } );
		await act( async () => {
			fireEvent.keyDown( input, { key: 'Enter' } );
		} );

		expect( saveRowField ).toHaveBeenCalledWith( 1, 'name', 'Grace' );
		expect( screen.getByRole( 'button', { name: 'Name' } ) ).toHaveFocus();
		expect( mockSpeak ).toHaveBeenCalledWith( 'Name saved.' );
	} );

	it( 'leaves focus alone when the editor closes because focus moved elsewhere', async () => {
		render(
			<>
				<button type="button">Elsewhere</button>
				<RowMutationContext.Provider
					value={ {
						saveRowField: jest.fn().mockResolvedValue( {} ),
						canEditCells: true,
					} }
				>
					<EditableCell
						item={ { id: 1, meta: { name: 'Ada' } } }
						fieldId="name"
						fieldType="text"
						label="Name"
					/>
				</RowMutationContext.Provider>
			</>
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Name' } ) );
		const input = screen.getByRole( 'textbox', { name: 'Name' } );
		const elsewhere = screen.getByRole( 'button', { name: 'Elsewhere' } );
		// Leaving the input saves it and closes the editor.
		await act( async () => {
			elsewhere.focus();
		} );
		expect( input ).not.toBeInTheDocument();

		expect( elsewhere ).toHaveFocus();
	} );

	it( 'opens the editor on F2', () => {
		renderTextCell();
		const shell = screen.getByRole( 'button', { name: 'Name' } );
		fireEvent.keyDown( shell, { key: 'F2' } );
		expect( screen.getByRole( 'textbox', { name: 'Name' } ) ).toHaveValue(
			'Ada'
		);
	} );

	it( 'starts editing with the character typed on the cell', () => {
		renderTextCell();
		const shell = screen.getByRole( 'button', { name: 'Name' } );
		fireEvent.keyDown( shell, { key: 'G' } );
		expect( screen.getByRole( 'textbox', { name: 'Name' } ) ).toHaveValue(
			'G'
		);
	} );

	it( 'only starts editing on typing in a table', () => {
		renderTextCell( undefined, 'grid' );
		fireEvent.keyDown( screen.getByRole( 'button', { name: 'Name' } ), {
			key: 'G',
		} );
		expect(
			screen.queryByRole( 'textbox', { name: 'Name' } )
		).not.toBeInTheDocument();
	} );

	it( 'starts editing a number only on a digit', () => {
		render(
			<RowMutationContext.Provider
				value={ {
					saveRowField: jest.fn().mockResolvedValue( {} ),
					canEditCells: true,
					layoutType: 'table',
				} }
			>
				<EditableCell
					item={ { id: 1, meta: { pages: 5 } } }
					fieldId="pages"
					fieldType="number"
					label="Pages"
				/>
			</RowMutationContext.Provider>
		);
		const shell = screen.getByRole( 'button', { name: 'Pages' } );
		for ( const key of [ 'a', '-', '.' ] ) {
			fireEvent.keyDown( shell, { key } );
		}
		expect(
			screen.queryByRole( 'spinbutton', { name: 'Pages' } )
		).not.toBeInTheDocument();
		fireEvent.keyDown( shell, { key: '7' } );
		expect(
			screen.getByRole( 'spinbutton', { name: 'Pages' } )
		).toHaveValue( 7 );
	} );

	it( 'moves to the cell below once Enter saves', async () => {
		const saveRowField = jest.fn().mockResolvedValue( {} );
		render(
			<RowMutationContext.Provider
				value={ {
					saveRowField,
					canEditCells: true,
					layoutType: 'table',
				} }
			>
				<table className="dataviews-view-table">
					<tbody>
						{ [ 'Ada', 'Grace' ].map( ( name, index ) => (
							<tr key={ name }>
								<td>
									<EditableCell
										item={ {
											id: index + 1,
											meta: { name },
										} }
										fieldId="name"
										fieldType="text"
										label={ `Name ${ index + 1 }` }
									/>
								</td>
							</tr>
						) ) }
					</tbody>
				</table>
			</RowMutationContext.Provider>
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Name 1' } ) );
		const input = screen.getByRole( 'textbox', { name: 'Name 1' } );
		input.focus();
		fireEvent.change( input, { target: { value: 'Ada L.' } } );
		await act( async () => {
			fireEvent.keyDown( input, { key: 'Enter' } );
		} );

		expect( saveRowField ).toHaveBeenCalledWith( 1, 'name', 'Ada L.' );
		expect(
			screen.getByRole( 'button', { name: 'Name 2' } )
		).toHaveFocus();
	} );

	it( 'leaves shortcuts with Ctrl or Cmd to the browser', () => {
		renderTextCell();
		const shell = screen.getByRole( 'button', { name: 'Name' } );
		fireEvent.keyDown( shell, { key: 'c', metaKey: true } );
		expect(
			screen.queryByRole( 'textbox', { name: 'Name' } )
		).not.toBeInTheDocument();
	} );

	function renderRow( saveRowField = jest.fn().mockResolvedValue( {} ) ) {
		render(
			<div className="cortext-data-view">
				<RowMutationContext.Provider
					value={ { saveRowField, canEditCells: true } }
				>
					{ [ 'First', 'Second' ].map( ( label ) => (
						<EditableCell
							key={ label }
							item={ { id: 1, meta: { [ label ]: label } } }
							fieldId={ label }
							fieldType="text"
							label={ label }
						/>
					) ) }
				</RowMutationContext.Provider>
			</div>
		);
		return saveRowField;
	}

	async function editAndTab( label, options ) {
		fireEvent.click( screen.getByRole( 'button', { name: label } ) );
		const input = screen.getByRole( 'textbox', { name: label } );
		fireEvent.change( input, { target: { value: 'Changed' } } );
		await act( async () => {
			fireEvent.keyDown( input, { key: 'Tab', ...options } );
		} );
	}

	it( 'saves on Tab and moves to the next value without opening it', async () => {
		const saveRowField = renderRow();
		await editAndTab( 'First' );

		expect( saveRowField ).toHaveBeenCalledWith( 1, 'First', 'Changed' );
		expect(
			screen.getByRole( 'button', { name: 'Second' } )
		).toHaveFocus();
		expect( screen.queryByRole( 'textbox' ) ).not.toBeInTheDocument();
	} );

	it( 'saves and stays on the last value when there is no next one', async () => {
		const saveRowField = renderRow();
		await editAndTab( 'Second' );

		expect( saveRowField ).toHaveBeenCalledWith( 1, 'Second', 'Changed' );
		expect(
			screen.getByRole( 'button', { name: 'Second' } )
		).toHaveFocus();
	} );

	it( 'stays in the editor when the save on Tab fails', async () => {
		renderRow( jest.fn().mockRejectedValue( new Error( 'offline' ) ) );
		await editAndTab( 'First' );

		expect(
			screen.getByRole( 'textbox', { name: 'First' } )
		).toHaveFocus();
	} );
} );

describe( 'SelectEditor', () => {
	it( 'describes its button with the chosen option', () => {
		render(
			<SelectEditor
				value="done"
				elements={ [ { value: 'done', label: 'Done' } ] }
				onCommit={ jest.fn() }
				label="Status"
				defaultOpen={ false }
			/>
		);
		expect(
			screen.getByRole( 'button', { name: 'Status' } )
		).toHaveAccessibleDescription( 'Done' );
	} );
} );

describe( 'Tab between cells', () => {
	// The real cells, so the hook's selectors are checked against them.
	function Row() {
		const cell = ( type, label, item = {} ) => (
			<EditableCell
				item={ { id: 1, meta: { [ label ]: 'done' }, ...item } }
				fieldId={ label }
				fieldType={ type }
				elements={ [ { value: 'done', label: 'Finished' } ] }
				label={ label }
			/>
		);
		return (
			<div className="cortext-data-view" ref={ useTabBetweenValues() }>
				<RowMutationContext.Provider
					value={ {
						saveRowField: jest.fn().mockResolvedValue( {} ),
						canEditCells: true,
					} }
				>
					{ cell( 'select', 'Status' ) }
					{ cell( 'text', 'Locked', { cortext_frozen: true } ) }
					{ cell( 'checkbox', 'Locked check', {
						cortext_frozen: true,
					} ) }
					{ cell( 'checkbox', 'Done' ) }
					{ cell( 'text', 'Notes' ) }
				</RowMutationContext.Provider>
			</div>
		);
	}

	it( 'stops at each editable cell and skips locked ones', () => {
		render( <Row /> );
		const status = screen.getByRole( 'button', { name: 'Status' } );
		const done = screen.getByRole( 'checkbox', { name: 'Done' } );
		const notes = screen.getByRole( 'button', { name: 'Notes' } );
		status.focus();
		fireEvent.keyDown( status, { key: 'Tab' } );
		expect( done ).toHaveFocus();
		fireEvent.keyDown( done, { key: 'Tab' } );
		expect( notes ).toHaveFocus();
		fireEvent.keyDown( notes, { key: 'Tab', shiftKey: true } );
		expect( done ).toHaveFocus();
	} );

	it( 'closes an open picker and moves on from its button', async () => {
		render( <Row /> );
		await act( async () => {
			fireEvent.click( screen.getByRole( 'button', { name: 'Status' } ) );
		} );
		expect(
			screen.getByRole( 'button', { name: 'Finished' } )
		).toBeInTheDocument();
		const trigger = screen.getByRole( 'button', { name: 'Status' } );
		await act( async () => {
			trigger.focus();
			fireEvent.keyDown( trigger, { key: 'Tab' } );
		} );

		expect(
			screen.queryByRole( 'button', { name: 'Finished' } )
		).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'checkbox', { name: 'Done' } )
		).toHaveFocus();
	} );
} );

describe( 'EditableCell editor save errors', () => {
	const options = [
		{ value: 'todo', label: 'To do' },
		{ value: 'done', label: 'Done' },
	];

	function renderCell( { fieldType, value, saveRowField, layoutType } ) {
		render(
			<RowMutationContext.Provider
				value={ { saveRowField, canEditCells: true, layoutType } }
			>
				<EditableCell
					item={ { id: 1, meta: { status: value } } }
					fieldId="status"
					fieldType={ fieldType }
					elements={ options }
					label="Status"
				/>
			</RowMutationContext.Provider>
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Status' } ) );
	}

	const errorText = ( message ) =>
		screen.queryByText( message, {
			selector: '.components-notice__content',
		} );

	it( 'keeps a select picker open with the error when the pick fails', async () => {
		const saveRowField = jest
			.fn()
			.mockRejectedValue( new Error( 'Could not save.' ) );
		renderCell( { fieldType: 'select', value: 'todo', saveRowField } );

		await act( async () => {
			fireEvent.click( screen.getByRole( 'button', { name: 'Done' } ) );
		} );

		expect( saveRowField ).toHaveBeenCalledWith( 1, 'status', 'done' );
		expect( errorText( 'Could not save.' ) ).not.toBeNull();
		expect(
			screen.getByRole( 'button', { name: 'Done' } )
		).toBeInTheDocument();
	} );

	it( 'shows the error when a relation pick fails', async () => {
		const saveRowField = jest
			.fn()
			.mockRejectedValue( new Error( 'Could not save.' ) );
		renderCell( { fieldType: 'relation', value: [], saveRowField } );

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Link document 5' } )
			);
		} );

		expect( saveRowField ).toHaveBeenCalledWith( 1, 'status', [ 5 ] );
		expect( errorText( 'Could not save.' ) ).not.toBeNull();
	} );

	it( 'drops the error of a save that fails after the editor closed', async () => {
		let fail;
		const saveRowField = jest.fn(
			() =>
				new Promise( ( resolve, reject ) => {
					fail = reject;
				} )
		);
		renderCell( { fieldType: 'relation', value: [], saveRowField } );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Link document 5' } )
		);
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Close relation picker' } )
		);
		await act( async () => fail( new Error( 'Could not save.' ) ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Status' } ) );

		expect( screen.getByTestId( 'relation-editor' ) ).toBeInTheDocument();
		expect( errorText( 'Could not save.' ) ).toBeNull();
	} );

	it( 'clears the error once a later pick saves', async () => {
		const settle = [];
		const saveRowField = jest.fn(
			() =>
				new Promise( ( resolve, reject ) =>
					settle.push( { resolve, reject } )
				)
		);
		renderCell( {
			fieldType: 'multiselect',
			value: [],
			saveRowField,
		} );

		fireEvent.click( screen.getByRole( 'button', { name: 'To do' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Done' } ) );
		await act( async () =>
			settle[ 0 ].reject( new Error( 'Could not save.' ) )
		);
		expect( errorText( 'Could not save.' ) ).not.toBeNull();
		await act( async () => settle[ 1 ].resolve( {} ) );

		expect( saveRowField ).toHaveBeenLastCalledWith( 1, 'status', [
			'todo',
			'done',
		] );
		expect( errorText( 'Could not save.' ) ).toBeNull();
	} );

	it( 'leaves an untouched number in exponent form as it is', async () => {
		const saveRowField = jest.fn().mockResolvedValue( {} );
		renderCell( {
			fieldType: 'number',
			value: 1e-7,
			saveRowField,
			layoutType: 'list',
		} );
		const input = screen.getByRole( 'textbox', { name: 'Status' } );

		await act( async () => {
			fireEvent.keyDown( input, { key: 'Enter' } );
		} );

		expect( saveRowField ).not.toHaveBeenCalled();
		expect(
			screen.queryByRole( 'textbox', { name: 'Status' } )
		).toBeNull();
	} );

	it( 'shows the error when a multiselect toggle fails', async () => {
		const saveRowField = jest
			.fn()
			.mockRejectedValue( new Error( 'Could not save.' ) );
		renderCell( {
			fieldType: 'multiselect',
			value: [ 'todo' ],
			saveRowField,
		} );

		await act( async () => {
			fireEvent.click( screen.getByRole( 'button', { name: 'Done' } ) );
		} );

		expect( saveRowField ).toHaveBeenCalledWith( 1, 'status', [
			'todo',
			'done',
		] );
		expect( errorText( 'Could not save.' ) ).not.toBeNull();
	} );

	it.each( [ '1,5', '-', 'abc' ] )(
		'keeps the list number editor open without saving %p',
		async ( draft ) => {
			const saveRowField = jest.fn().mockResolvedValue( {} );
			renderCell( {
				fieldType: 'number',
				value: 12,
				saveRowField,
				layoutType: 'list',
			} );
			const input = screen.getByRole( 'textbox', { name: 'Status' } );

			fireEvent.change( input, { target: { value: draft } } );
			await act( async () => {
				fireEvent.keyDown( input, { key: 'Enter' } );
			} );

			expect( saveRowField ).not.toHaveBeenCalled();
			expect(
				errorText(
					"Couldn't save this number. Use digits and a dot for decimals, like 1.5."
				)
			).not.toBeNull();
		}
	);

	it.each( [
		[ '1.5', 1.5 ],
		[ ' 3 ', 3 ],
		[ ' ', null ],
	] )(
		'saves %p from the list number editor as %p',
		async ( draft, expected ) => {
			const saveRowField = jest.fn().mockResolvedValue( {} );
			renderCell( {
				fieldType: 'number',
				value: 12,
				saveRowField,
				layoutType: 'list',
			} );
			const input = screen.getByRole( 'textbox', { name: 'Status' } );

			fireEvent.change( input, { target: { value: draft } } );
			await act( async () => {
				fireEvent.keyDown( input, { key: 'Enter' } );
			} );

			expect( saveRowField ).toHaveBeenCalledWith(
				1,
				'status',
				expected
			);
		}
	);
} );
