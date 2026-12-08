import { fireEvent, render, screen } from '@testing-library/react';

jest.mock( '@wordpress/block-editor', () => ( {
	__esModule: true,
	BlockControls: ( { children } ) => <div role="toolbar">{ children }</div>,
	useBlockProps: () => ( { className: 'wp-block-cortext-callout' } ),
	useInnerBlocksProps: ( props ) => props,
	useSettings: () => [
		[],
		[],
		[
			{ slug: 'gray', name: 'Gray', color: '#5a5a5a' },
			{ slug: 'gray-tint', name: 'Gray background', color: '#9ca3af29' },
			{ slug: 'red', name: 'Red', color: '#98403d' },
			{ slug: 'red-tint', name: 'Red background', color: '#ef444429' },
		],
	],
} ) );

jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	Button: ( { children, onClick } ) => (
		<button type="button" onClick={ onClick }>
			{ children }
		</button>
	),
	MenuGroup: ( { children, label } ) => (
		<div role="group" aria-label={ label }>
			{ children }
		</div>
	),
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

const mockPickerProps = [];

// Stand-in picker: one button that removes the icon, one that picks a glyph.
jest.mock( '../../../src/components/DocumentIdentityControls', () => ( {
	__esModule: true,
	IconPicker: ( { onChange, renderToggle, ...props } ) => (
		<>
			{ mockPickerProps.push( props ) && null }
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
				...attributes,
			} }
			setAttributes={ setAttributes }
			context={ { postId: 7 } }
		/>
	);
	return { ...view, setAttributes };
}

describe( 'callout edit', () => {
	it( 'splits the palette into text and background colors', () => {
		renderEdit();

		expect(
			screen
				.getAllByRole( 'menuitemradio' )
				.map( ( item ) => item.textContent )
		).toEqual( [
			'Default',
			'AGray',
			'ARed',
			'Gray background',
			'Red background',
		] );
	} );

	it( 'keeps one color at a time', () => {
		const { setAttributes } = renderEdit( {
			backgroundColor: 'gray-tint',
		} );

		expect(
			screen.getByRole( 'menuitemradio', { name: 'Gray background' } )
		).toHaveAttribute( 'aria-checked', 'true' );

		fireEvent.click( screen.getByRole( 'menuitemradio', { name: 'Red' } ) );
		expect( setAttributes ).toHaveBeenLastCalledWith( {
			textColor: 'red',
			backgroundColor: undefined,
		} );

		fireEvent.click(
			screen.getByRole( 'menuitemradio', { name: 'Default' } )
		);
		expect( setAttributes ).toHaveBeenLastCalledWith( {
			textColor: undefined,
			backgroundColor: undefined,
		} );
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

	it( 'lets both pickers upload an image for the document', () => {
		mockPickerProps.length = 0;
		renderEdit();

		expect( mockPickerProps ).toHaveLength( 2 );
		mockPickerProps.forEach( ( props ) =>
			expect( props ).toMatchObject( { showUpload: true, postId: 7 } )
		);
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
