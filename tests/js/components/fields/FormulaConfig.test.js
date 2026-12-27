import { fireEvent, render, screen } from '@testing-library/react';

jest.mock( '@wordpress/i18n', () => ( {
	__: ( value ) =>
		( {
			'Built-in property': 'Campo integrado',
			Created: 'Creación',
			'Date and time': 'Fecha y hora',
			'Last edited': 'Última edición',
			Text: 'Texto',
			Title: 'Título',
		} )[ value ] ?? value,
} ) );

jest.mock( '@wordpress/components', () => {
	const { createElement } = require( '@wordpress/element' );

	return {
		Button: ( {
			children,
			icon,
			isBusy,
			isPressed,
			label,
			onClick,
			size,
			variant,
			...props
		} ) =>
			createElement(
				'button',
				{
					...props,
					type: 'button',
					'aria-label': label,
					'aria-pressed': isPressed,
					onClick,
				},
				children ?? label
			),
		Notice: ( { children } ) => createElement( 'div', null, children ),
	};
} );

jest.mock( '../../../../src/components/CollectionFieldsContext', () => ( {
	useCollectionFieldsContext: jest.fn( () => ( { fields: [] } ) ),
} ) );

import FormulaConfig from '../../../../src/components/fields/FormulaConfig';
import { useCollectionFieldsContext } from '../../../../src/components/CollectionFieldsContext';

describe( 'FormulaConfig localized system field suggestions', () => {
	beforeEach( () => {
		useCollectionFieldsContext.mockReturnValue( { fields: [] } );
	} );

	it( 'shows a localized label but inserts the canonical reference name', () => {
		const onSubmit = jest.fn();
		const originalRequestAnimationFrame = window.requestAnimationFrame;
		window.requestAnimationFrame = ( callback ) => callback();

		try {
			render(
				<FormulaConfig onBack={ jest.fn() } onSubmit={ onSubmit } />
			);

			const editor = screen.getByLabelText( 'Formula' );
			fireEvent.change( editor, {
				target: { value: 'field("Tít', selectionStart: 10 },
			} );

			const titleSuggestion = screen.getByRole( 'option', {
				name: /Título/,
			} );
			expect( titleSuggestion ).toHaveTextContent( 'Texto' );

			fireEvent.mouseDown( titleSuggestion );

			expect( editor ).toHaveValue( 'field("Title")' );
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Create formula' } )
			);
			expect( onSubmit ).toHaveBeenCalledWith( 'field("Title")' );
		} finally {
			window.requestAnimationFrame = originalRequestAnimationFrame;
		}
	} );

	it.each( [
		[ 'its own name', [], 'field("Recipe")' ],
		[
			'"Title" when a property has that name',
			[ { cortextType: 'text', label: 'Recipe', recordId: 42 } ],
			'field("Title")',
		],
	] )( 'inserts a renamed title by %s', ( _, fields, inserted ) => {
		useCollectionFieldsContext.mockReturnValue( {
			collection: { meta: { cortext_title_name: 'Recipe' } },
			fields,
		} );
		const frame = jest
			.spyOn( window, 'requestAnimationFrame' )
			.mockImplementation( ( callback ) => callback() );
		render( <FormulaConfig onBack={ jest.fn() } onSubmit={ jest.fn() } /> );
		const editor = screen.getByLabelText( 'Formula' );
		fireEvent.change( editor, {
			target: { value: 'field("Rec', selectionStart: 10 },
		} );

		fireEvent.mouseDown(
			screen
				.getAllByRole( 'option', { name: /Recipe/ } )
				.find( ( { textContent } ) =>
					textContent.includes( 'Campo integrado' )
				)
		);

		expect( editor ).toHaveValue( inserted );
		frame.mockRestore();
	} );

	it( 'distinguishes a localized built-in field from a custom field with the same label', () => {
		useCollectionFieldsContext.mockReturnValue( {
			fields: [
				{
					cortextType: 'text',
					label: 'Título',
					recordId: 42,
				},
			],
		} );
		const originalRequestAnimationFrame = window.requestAnimationFrame;
		window.requestAnimationFrame = ( callback ) => callback();

		try {
			render(
				<FormulaConfig onBack={ jest.fn() } onSubmit={ jest.fn() } />
			);

			const editor = screen.getByLabelText( 'Formula' );
			fireEvent.change( editor, {
				target: { value: 'field("Tít', selectionStart: 10 },
			} );

			const suggestions = screen.getAllByRole( 'option', {
				name: /Título/,
			} );
			expect( suggestions ).toHaveLength( 2 );
			const builtIn = suggestions.find( ( suggestion ) =>
				suggestion.textContent.includes( 'Campo integrado' )
			);
			expect( builtIn ).toBeDefined();

			fireEvent.mouseDown( builtIn );
			expect( editor ).toHaveValue( 'field("Title")' );

			fireEvent.change( editor, {
				target: { value: 'field("Tít', selectionStart: 10 },
			} );
			const custom = screen
				.getAllByRole( 'option', { name: /Título/ } )
				.find(
					( suggestion ) =>
						! suggestion.textContent.includes( 'Campo integrado' )
				);
			expect( custom ).toBeDefined();
			fireEvent.mouseDown( custom );
			expect( editor ).toHaveValue( 'field("Título")' );
		} finally {
			window.requestAnimationFrame = originalRequestAnimationFrame;
		}
	} );
} );

describe( 'FormulaConfig functions', () => {
	let originalRequestAnimationFrame;

	beforeEach( () => {
		useCollectionFieldsContext.mockReturnValue( { fields: [] } );
		originalRequestAnimationFrame = window.requestAnimationFrame;
		window.requestAnimationFrame = ( callback ) => callback();
	} );

	afterEach( () => {
		window.requestAnimationFrame = originalRequestAnimationFrame;
	} );

	it( 'completes a function called on a value', () => {
		render( <FormulaConfig onBack={ jest.fn() } onSubmit={ jest.fn() } /> );

		const editor = screen.getByLabelText( 'Formula' );
		fireEvent.change( editor, {
			target: { value: '"7".padS', selectionStart: 8 },
		} );
		fireEvent.mouseDown(
			screen.getByRole( 'option', { name: /padStart/ } )
		);

		expect( editor ).toHaveValue( '"7".padStart()' );
	} );

	it( 'highlights word operators and names a formula binds', () => {
		const { container } = render(
			<FormulaConfig onBack={ jest.fn() } onSubmit={ jest.fn() } />
		);

		fireEvent.change( screen.getByLabelText( 'Formula' ), {
			target: {
				value: 'let(x, 1, x > 0 and nope(x))',
				selectionStart: 0,
			},
		} );

		const tokens = ( type ) =>
			Array.from(
				container.querySelectorAll(
					`.cortext-formula-token--${ type }`
				)
			).map( ( token ) => token.textContent );
		expect( tokens( 'operator' ) ).toContain( 'and' );
		expect( tokens( 'function' ) ).toContain( 'let' );
		expect( tokens( 'plain' ) ).toContain( 'x' );
		expect( tokens( 'unknown' ) ).toEqual( [ 'nope' ] );
	} );

	it( 'suggests rollups that give one value, but not lists of values', () => {
		useCollectionFieldsContext.mockReturnValue( {
			fields: [
				{ cortextType: 'multiselect', label: 'Tags', recordId: 7 },
				{ cortextType: 'relation', label: 'Tasks', recordId: 8 },
				{
					cortextType: 'rollup',
					type: 'number',
					rollupAggregator: 'count',
					label: 'Task count',
					recordId: 9,
				},
				{
					cortextType: 'rollup',
					type: 'array',
					rollupAggregator: 'show_original',
					label: 'Task names',
					recordId: 10,
				},
			],
		} );
		render( <FormulaConfig onBack={ jest.fn() } onSubmit={ jest.fn() } /> );

		fireEvent.change( screen.getByLabelText( 'Formula' ), {
			target: { value: 'prop("Ta', selectionStart: 8 },
		} );

		expect(
			screen.getByRole( 'option', { name: /Tags/ } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'option', { name: /^Tasks/ } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'option', { name: /Task count/ } )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'option', { name: /Task names/ } )
		).not.toBeInTheDocument();
	} );

	it( 'lists every function in the reference by section', () => {
		render( <FormulaConfig onBack={ jest.fn() } onSubmit={ jest.fn() } /> );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Show formula reference' } )
		);

		const numbers = screen
			.getByRole( 'heading', { name: 'Numbers' } )
			.closest( 'section' );
		expect( numbers ).toHaveTextContent( 'round(number, decimals)' );
		expect( numbers ).not.toHaveTextContent( 'dateAdd' );
		expect(
			screen
				.getByRole( 'heading', { name: 'Dates' } )
				.closest( 'section' )
		).toHaveTextContent( 'dateAdd(date, amount, "days")' );
		expect(
			screen
				.getByRole( 'heading', { name: 'Lists' } )
				.closest( 'section' )
		).toHaveTextContent( 'filter(list, condition)' );
	} );
} );
