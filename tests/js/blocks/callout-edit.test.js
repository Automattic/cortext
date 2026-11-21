import { fireEvent, render, screen } from '@testing-library/react';

jest.mock( '@wordpress/block-editor', () => ( {
	__esModule: true,
	BlockControls: ( { children } ) => <div role="toolbar">{ children }</div>,
	useBlockProps: ( props ) => ( {
		...props,
		className: `wp-block-cortext-callout ${ props.className }`,
	} ),
	useInnerBlocksProps: ( props ) => props,
} ) );

jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	Button: ( { children, onClick } ) => (
		<button type="button" onClick={ onClick }>
			{ children }
		</button>
	),
	MenuGroup: ( { children } ) => <div role="menu">{ children }</div>,
	MenuItem: ( { children, onClick, isSelected } ) => (
		<button
			type="button"
			role="menuitemradio"
			aria-checked={ isSelected }
			onClick={ onClick }
		>
			{ children }
		</button>
	),
	ToolbarButton: ( { label, onClick } ) => (
		<button type="button" onClick={ onClick }>
			{ label }
		</button>
	),
	ToolbarDropdownMenu: ( { children } ) => children( { onClose() {} } ),
	ToolbarGroup: ( { children } ) => <div>{ children }</div>,
} ) );

jest.mock( '../../../src/components/DocumentIcon', () => ( {
	__esModule: true,
	default: ( { icon } ) => <span data-testid="icon">{ icon }</span>,
} ) );

// Stand-in picker: one button that removes the icon, one that picks a glyph.
jest.mock( '../../../src/components/DocumentIdentityControls', () => ( {
	__esModule: true,
	IconPicker: ( { onChange, renderToggle } ) => (
		<>
			{ renderToggle( { onToggle() {} } ) }
			<button type="button" onClick={ () => onChange( '' ) }>
				Pick none
			</button>
			<button
				type="button"
				onClick={ () =>
					onChange( JSON.stringify( { type: 'wp', name: 'info' } ) )
				}
			>
				Pick glyph
			</button>
		</>
	),
} ) );

import Edit from '../../../src/blocks/callout/edit';

function renderEdit( attributes ) {
	const setAttributes = jest.fn();
	const view = render(
		<Edit
			attributes={ {
				icon: { type: 'emoji', value: '💡' },
				color: 'gray',
				...attributes,
			} }
			setAttributes={ setAttributes }
		/>
	);
	return { ...view, setAttributes };
}

describe( 'callout edit', () => {
	it( 'tints the box with the chosen color', () => {
		const { container } = renderEdit( { color: 'blue' } );

		expect(
			container.querySelector( '.wp-block-cortext-callout' )
		).toHaveClass( 'has-callout-color-blue' );
	} );

	it( 'falls back to gray for an unknown color', () => {
		const { container } = renderEdit( { color: 'chartreuse' } );

		expect(
			container.querySelector( '.wp-block-cortext-callout' )
		).toHaveClass( 'has-callout-color-gray' );
	} );

	it( 'sets the color from the toolbar menu', () => {
		const { setAttributes } = renderEdit();

		fireEvent.click( screen.getByRole( 'menuitemradio', { name: 'Red' } ) );

		expect( setAttributes ).toHaveBeenCalledWith( { color: 'red' } );
		expect(
			screen.getByRole( 'menuitemradio', { name: 'Gray' } )
		).toHaveAttribute( 'aria-checked', 'true' );
	} );

	it( 'stores picked icons as objects and removal as null', () => {
		const { setAttributes } = renderEdit();

		fireEvent.click(
			screen.getAllByRole( 'button', { name: 'Pick glyph' } )[ 0 ]
		);
		fireEvent.click(
			screen.getAllByRole( 'button', { name: 'Pick none' } )[ 0 ]
		);

		expect( setAttributes ).toHaveBeenNthCalledWith( 1, {
			icon: { type: 'wp', name: 'info' },
		} );
		expect( setAttributes ).toHaveBeenNthCalledWith( 2, { icon: null } );
	} );

	it( 'drops the icon column when there is no icon', () => {
		const { container } = renderEdit( { icon: null } );

		expect(
			container.querySelector( '.wp-block-cortext-callout__icon' )
		).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Add icon' } )
		).toBeVisible();
	} );
} );
