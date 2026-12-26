import { act, fireEvent, render, screen } from '@testing-library/react';

let mockDnd = null;
let mockPicked = [];

jest.mock( '@wordpress/components', () => {
	const { createElement, forwardRef } = require( '@wordpress/element' );

	const Button = forwardRef( ( props, ref ) => {
		const { children, label, onClick, variant, size, ...rest } = props;
		return createElement(
			'button',
			{
				ref,
				type: 'button',
				onClick,
				'aria-label': label,
				...rest,
			},
			children ?? label
		);
	} );
	Button.displayName = 'Button';

	const Popover = ( { children } ) => createElement( 'div', null, children );

	return {
		__esModule: true,
		Button,
		Popover,
	};
} );

jest.mock( '@dnd-kit/core', () => ( {
	...jest.requireActual( '@dnd-kit/core' ),
	DndContext: ( props ) => {
		mockDnd = props;
		return props.children;
	},
	DragOverlay: ( { children } ) => children ?? null,
} ) );

jest.mock( '@dnd-kit/sortable', () => ( {
	...jest.requireActual( '@dnd-kit/sortable' ),
	SortableContext: ( { children } ) => children,
	useSortable: () => ( {
		attributes: {},
		listeners: {},
		setNodeRef: () => {},
		transform: null,
		transition: undefined,
	} ),
} ) );

jest.mock( '../../../../src/components/MediaPicker', () => ( {
	__esModule: true,
	default: ( { onSelect, render: renderTrigger } ) =>
		renderTrigger( { open: () => onSelect( mockPicked ) } ),
} ) );

import FilesEdit from '../../../../src/components/fields/FilesEdit';

const photo = {
	id: 11,
	url: 'https://example.test/photo.jpg',
	thumbnail: 'https://example.test/photo-150x150.jpg',
	filename: 'photo.jpg',
	mime: 'image/jpeg',
	alt: '',
};
const contract = {
	id: 12,
	url: 'https://example.test/contract.pdf',
	thumbnail: '',
	filename: 'contract.pdf',
	mime: 'application/pdf',
	alt: '',
};

function renderEditor( value, onSave = jest.fn() ) {
	render(
		<FilesEdit
			rowId={ 5 }
			value={ value }
			onSave={ onSave }
			onCancel={ jest.fn() }
			label="Attachments"
		/>
	);
	return onSave;
}

describe( 'FilesEdit', () => {
	beforeEach( () => {
		mockDnd = null;
		mockPicked = [];
	} );

	it( 'shows a thumbnail for images and the filename for other files', () => {
		renderEditor( [ photo, contract ] );

		expect(
			screen.getAllByRole( 'img', { name: 'photo.jpg' } ).length
		).toBeGreaterThan( 0 );
		expect( screen.getAllByText( 'contract.pdf' ).length ).toBeGreaterThan(
			0
		);
	} );

	it( 'opens each file in a new tab without saving', () => {
		const onSave = renderEditor( [ photo, contract ] );

		const open = screen.getByRole( 'link', { name: 'Open contract.pdf' } );
		expect( open ).toHaveAttribute( 'href', contract.url );
		expect( open ).toHaveAttribute( 'target', '_blank' );
		expect( open ).toHaveAttribute( 'rel', 'noreferrer' );

		fireEvent.click( open );
		expect( onSave ).not.toHaveBeenCalled();
	} );

	it( 'saves the remaining IDs when a file is removed', () => {
		const onSave = renderEditor( [ photo, contract ] );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Remove photo.jpg' } )
		);

		expect( onSave ).toHaveBeenCalledWith( [ 12 ] );
		expect(
			screen.getByRole( 'button', { name: 'Add files' } )
		).toHaveFocus();
	} );

	it( 'shows the stored files again when a save fails', async () => {
		mockPicked = [ contract ];
		renderEditor( [ photo ], jest.fn().mockResolvedValue( false ) );
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Add files' } )
			);
		} );

		expect(
			screen.queryByRole( 'button', { name: 'Remove contract.pdf' } )
		).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Remove photo.jpg' } )
		).toBeInTheDocument();
	} );

	it( 'saves the new order after a drag', () => {
		const onSave = renderEditor( [ photo, contract ] );

		act( () => {
			mockDnd.onDragEnd( { active: { id: 12 }, over: { id: 11 } } );
		} );

		expect( onSave ).toHaveBeenCalledWith( [ 12, 11 ] );
	} );

	it( 'names the files it announces while one is dragged', () => {
		renderEditor( [ photo, contract ] );
		const { announcements } = mockDnd.accessibility;

		expect( announcements.onDragStart( { active: { id: 12 } } ) ).toBe(
			'Picked up contract.pdf.'
		);
		expect(
			announcements.onDragOver( {
				active: { id: 12 },
				over: { id: 11 },
			} )
		).toBe( 'contract.pdf is over photo.jpg.' );
	} );

	it( 'lifts a tilted copy of the dragged file over the popover', () => {
		const onSave = renderEditor( [ photo, contract ] );
		const copy = () =>
			document.body.querySelector( '.cortext-files-edit__drag-copy' );

		act( () => mockDnd.onDragStart( { active: { id: 12 } } ) );

		expect( copy() ).toHaveClass( 'cortext-drag-lift--card' );
		expect( copy() ).toHaveTextContent( 'contract.pdf' );
		expect( copy().closest( '.cortext-files-edit' ) ).toBeNull();

		act( () => mockDnd.onDragCancel() );

		expect( copy() ).toBeNull();
		expect( onSave ).not.toHaveBeenCalled();
	} );

	it( 'appends picked attachments and skips ones already attached', () => {
		mockPicked = [
			{ id: 11, type: 'image', url: photo.url },
			{
				id: 13,
				type: 'application',
				url: 'https://example.test/notes.txt',
				filename: 'notes.txt',
				mime: 'text/plain',
			},
		];
		const onSave = renderEditor( [ photo ] );

		fireEvent.click( screen.getByRole( 'button', { name: 'Add files' } ) );

		expect( onSave ).toHaveBeenCalledWith( [ 11, 13 ] );
		expect( screen.getAllByText( 'notes.txt' ).length ).toBeGreaterThan(
			0
		);
	} );

	it( 'ignores values that are not hydrated attachments', () => {
		renderEditor( [ 11, '12' ] );

		expect( screen.getByText( 'Add files…' ) ).toBeInTheDocument();
	} );
} );

describe( 'fileFromAttachment', () => {
	const { fileFromAttachment } = jest.requireActual(
		'../../../../src/components/fields/FilesPreview'
	);

	it( "uses a PDF's generated preview as its thumbnail", () => {
		const file = fileFromAttachment( {
			id: 21,
			type: 'application',
			url: 'https://example.test/brief.pdf',
			filename: 'brief.pdf',
			mime: 'application/pdf',
			sizes: {
				full: { url: 'https://example.test/brief-pdf.jpg' },
				thumbnail: {
					url: 'https://example.test/brief-pdf-116x150.jpg',
				},
			},
		} );

		expect( file.thumbnail ).toBe(
			'https://example.test/brief-pdf-116x150.jpg'
		);
	} );

	it( 'leaves files without a preview with no thumbnail', () => {
		const file = fileFromAttachment( {
			id: 22,
			type: 'text',
			url: 'https://example.test/notes.txt',
			filename: 'notes.txt',
		} );

		expect( file.thumbnail ).toBe( '' );
	} );
} );

describe( 'filesPreviewField', () => {
	const { filesPreviewField } = jest.requireActual(
		'../../../../src/components/fields/FilesPreview'
	);
	const field = filesPreviewField( { id: 'field-7', label: 'Scans' } );
	const Render = field.render;

	it( 'is a media field named after the files property', () => {
		expect( field ).toEqual(
			expect.objectContaining( {
				id: 'preview-field-7',
				type: 'media',
				label: 'Scans preview',
			} )
		);
	} );

	it( 'shows the first image, skipping other files', () => {
		const { container } = render(
			<Render
				field={ field }
				item={ {
					meta: {
						'field-7': [
							{
								...contract,
								thumbnail:
									'https://example.test/contract-pdf-116x150.jpg',
							},
							{
								...photo,
								preview: 'https://example.test/photo-1024.jpg',
							},
						],
					},
				} }
			/>
		);

		expect( container.querySelector( 'img' ) ).toHaveAttribute(
			'src',
			'https://example.test/photo-1024.jpg'
		);
	} );

	it( 'renders nothing without an image', () => {
		const { container } = render(
			<Render
				field={ field }
				item={ { meta: { 'field-7': [ contract ] } } }
			/>
		);

		expect( container ).toBeEmptyDOMElement();
	} );
} );
