/**
 * Render and prop-contract tests for `src/components/sidebar/DocumentRow.js`.
 *
 * DocumentRow has two modes derived from the record's capabilities:
 *  - hierarchy (pages and collections without a trait term): real chevron,
 *    recursive children, three drop zones, add-child button.
 *  - leaf (rows — documents tagged with a trait term): chevron placeholder,
 *    no children, two drop zones, no add-child.
 *
 * The `documents` module is mocked so tests can inspect actions and feature
 * resolution without mounting the full sidebar provider stack each time.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { select } from '@wordpress/data';
import { store as noticesStore } from '@wordpress/notices';
import { DndContext } from '@dnd-kit/core';

const mockRename = jest.fn();
const mockDuplicate = jest.fn();
const mockArchive = jest.fn();
const mockTrash = jest.fn();
const mockRequestFromActivation = jest.fn();
const mockRequestForDocument = jest.fn();

jest.mock( '../../../../src/components/SurfaceFocusContext', () => ( {
	useSurfaceFocusIntent: () => ( {
		requestFromActivation: mockRequestFromActivation,
		requestForDocument: mockRequestForDocument,
	} ),
} ) );

jest.mock( '../../../../src/documents', () => {
	const ReactLib = require( 'react' );
	return {
		__esModule: true,
		useDocumentActions: () => ( {
			rename: mockRename,
			duplicate: mockDuplicate,
			archive: mockArchive,
			trash: mockTrash,
		} ),
		useDocumentRecord: ( record ) => {
			const { documentFeatures } = jest.requireActual(
				'../../../../src/documents/capabilities'
			);
			return {
				title:
					record?.title?.rendered?.trim() ||
					record?.title?.raw?.trim() ||
					'(untitled)',
				icon: ReactLib.createElement( 'span', {
					'data-testid': 'mock-icon',
				} ),
				features: documentFeatures( record ),
			};
		},
	};
} );

import DocumentRow from '../../../../src/components/sidebar/DocumentRow';

function makePage( overrides = {} ) {
	return {
		id: 1,
		type: 'crtxt_document',
		title: { rendered: 'Hello', raw: 'Hello' },
		cortext_has_tree_children: false,
		...overrides,
	};
}

function makeRow( overrides = {} ) {
	return {
		id: 7,
		type: 'crtxt_document',
		crtxt_trait: [ 12 ],
		cortext_in_tree: false,
		title: { rendered: 'Books', raw: 'Books' },
		...overrides,
	};
}

function makeCollection( overrides = {} ) {
	return {
		id: 5,
		type: 'crtxt_document',
		cortext_defines_trait: true,
		title: { rendered: 'Tasks', raw: 'Tasks' },
		...overrides,
	};
}

function baseProps( overrides = {} ) {
	return {
		record: makePage(),
		childNodes: [],
		depth: 0,
		expandedIds: new Set(),
		draggedId: null,
		activeDrop: null,
		isSelected: false,
		onSelect: jest.fn(),
		onToggleExpand: jest.fn(),
		onLoadMore: jest.fn(),
		onCreateChild: jest.fn(),
		onCreateChildCollection: jest.fn(),
		isFavorite: false,
		isFavoriteDisabled: false,
		onToggleFavorite: jest.fn(),
		isHome: false,
		onSetHome: jest.fn(),
		isHomeUpdating: false,
		autoRenameId: null,
		onAutoRenameConsumed: jest.fn(),
		...overrides,
	};
}

function renderRow( overrides = {}, wrapperProps = {} ) {
	const props = baseProps( overrides );
	const utils = render(
		<DndContext>
			<ul { ...wrapperProps }>
				<DocumentRow { ...props } />
			</ul>
		</DndContext>
	);
	return { ...utils, props };
}

// Popover positioning can finish after a test has already unmounted. Jest
// then sees React's act warning during the next test and fails the suite.
// Ignore only that warning; every other console.error should still fail.
// eslint-disable-next-line no-console
const originalError = console.error;
beforeEach( () => {
	mockRename.mockReset();
	mockRename.mockResolvedValue( null );
	mockDuplicate.mockReset();
	mockDuplicate.mockResolvedValue( null );
	mockArchive.mockReset();
	mockArchive.mockResolvedValue( null );
	mockTrash.mockReset();
	mockTrash.mockResolvedValue( null );
	mockRequestFromActivation.mockReset();
	mockRequestForDocument.mockReset();
	jest.spyOn( console, 'error' ).mockImplementation( ( ...args ) => {
		const first = args[ 0 ];
		if (
			typeof first === 'string' &&
			first.includes( 'inside a test was not wrapped in act' )
		) {
			return;
		}
		originalError( ...args );
	} );
} );

afterEach( () => {
	// eslint-disable-next-line no-console
	console.error.mockRestore?.();
} );

describe( 'DocumentRow (hierarchical mode)', () => {
	it( 'renders the record title', () => {
		const { container } = renderRow();
		expect(
			container.querySelector( '.cortext-sidebar__title' )
		).toHaveTextContent( 'Hello' );
	} );

	it( 'falls back to "(untitled)" when the title is blank', () => {
		const { container } = renderRow( {
			record: makePage( { title: { rendered: '', raw: '' } } ),
		} );
		expect(
			container.querySelector( '.cortext-sidebar__title' )
		).toHaveTextContent( '(untitled)' );
	} );

	it( 'exposes its depth so CSS can indent the row and place its line', () => {
		const { container } = renderRow( { depth: 3 } );
		const node = container.querySelector( '.cortext-sidebar__node' );
		expect( node.style.getPropertyValue( '--cortext-depth' ) ).toBe( '3' );
	} );

	it( 'renders a chevron when the node has children', () => {
		const { container } = renderRow( {
			childNodes: [ { page: { id: 2 }, children: [] } ],
		} );
		expect(
			container.querySelector(
				'.cortext-sidebar__chevron:not(.cortext-sidebar__chevron--placeholder)'
			)
		).toBeTruthy();
	} );

	it( 'shows a chevron when the API says the branch has children', () => {
		const { container } = renderRow( {
			record: makePage( { cortext_has_tree_children: true } ),
		} );
		expect(
			container.querySelector(
				'.cortext-sidebar__chevron:not(.cortext-sidebar__chevron--placeholder)'
			)
		).toBeTruthy();
	} );

	it( 'shows a chevron placeholder when the API says there are no children', () => {
		const { container } = renderRow();
		expect(
			container.querySelector( '.cortext-sidebar__chevron--placeholder' )
		).toBeTruthy();
	} );

	it( 'keeps the placeholder after an empty branch loads', () => {
		const { container } = renderRow( {
			record: makePage( { cortext_has_tree_children: true } ),
			childBranch: {
				records: [],
				page: 1,
				total: 0,
				totalPages: 0,
				isLoading: false,
				hasResolved: true,
				error: null,
			},
		} );
		expect(
			container.querySelector( '.cortext-sidebar__chevron--placeholder' )
		).toBeTruthy();
	} );

	it( 'toggles an unloaded branch when its chevron is clicked', () => {
		const { props } = renderRow( {
			record: makePage( { cortext_has_tree_children: true } ),
		} );
		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Expand',
			} )
		);
		expect( props.onToggleExpand ).toHaveBeenCalledWith( 1 );
	} );

	it( 'exposes three drop zones (before / inside / after)', () => {
		const { container } = renderRow();
		expect(
			container.querySelectorAll( '.cortext-sidebar__drop-zone' )
		).toHaveLength( 3 );
		expect(
			container.querySelector( '.cortext-sidebar__drop-zone--inside' )
		).toBeTruthy();
	} );

	it( 'renders an add-child button', () => {
		const { props } = renderRow();
		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'New document inside “Hello”',
			} )
		);
		expect( props.onCreateChild ).toHaveBeenCalledWith( 1 );
	} );

	it( 'keeps the add-child button for a page that carries a trait', () => {
		const { props } = renderRow( {
			record: makePage( { crtxt_trait: [ 12 ], cortext_in_tree: true } ),
		} );
		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'New document inside “Hello”',
			} )
		);
		expect( props.onCreateChild ).toHaveBeenCalledWith( 1 );
	} );

	it( 'creates a child collection from the menu', () => {
		const { container, props } = renderRow();
		fireEvent.click( container.querySelector( '.cortext-sidebar__menu' ) );
		fireEvent.click(
			screen.getByRole( 'menuitem', {
				name: 'Add collection inside',
			} )
		);
		expect( props.onCreateChildCollection ).toHaveBeenCalledWith( 1 );
	} );

	it( 'creates a child document from a page template in the menu', () => {
		const template = { id: 9, title: 'Brief' };
		const { container, props } = renderRow( {
			onCreateBlankChild: jest.fn(),
			pageTemplates: [ template ],
			onCreateChildFromTemplate: jest.fn(),
		} );
		fireEvent.click( container.querySelector( '.cortext-sidebar__menu' ) );
		fireEvent.click(
			screen.getByRole( 'menuitem', {
				name: 'Add document from “Brief”',
			} )
		);
		expect( props.onCreateChildFromTemplate ).toHaveBeenCalledWith(
			1,
			template
		);
	} );

	it( 'offers More templates when the menu leaves some out', () => {
		const { container, props } = renderRow( {
			onCreateBlankChild: jest.fn(),
			pageTemplates: [ { id: 9, title: 'Brief' } ],
			onChooseChildTemplate: jest.fn(),
		} );
		fireEvent.click( container.querySelector( '.cortext-sidebar__menu' ) );
		fireEvent.click(
			screen.getByRole( 'menuitem', { name: 'More templates…' } )
		);
		expect( props.onChooseChildTemplate ).toHaveBeenCalledWith( 1 );
	} );

	it( 'hides template actions when the experiment is disabled', () => {
		const { container } = renderRow( {
			pageTemplates: [ { id: 9, title: 'Brief' } ],
			onCreateChildFromTemplate: jest.fn(),
		} );
		fireEvent.click( container.querySelector( '.cortext-sidebar__menu' ) );

		expect(
			screen.queryByRole( 'menuitem', {
				name: 'Add blank document',
			} )
		).toBeNull();
		expect(
			screen.queryByRole( 'menuitem', {
				name: 'Add document from “Brief”',
			} )
		).toBeNull();
	} );

	it( 'does not show the child collection action for collections', () => {
		const { container } = renderRow( { record: makeCollection() } );
		fireEvent.click( container.querySelector( '.cortext-sidebar__menu' ) );
		expect(
			screen.queryByRole( 'menuitem', {
				name: 'Add collection inside',
			} )
		).toBeNull();
	} );

	it( 'calls onSelect with the record when the title is clicked', () => {
		const { container, props } = renderRow();
		fireEvent.click( container.querySelector( '.cortext-sidebar__title' ), {
			detail: 0,
		} );
		expect( mockRequestFromActivation ).toHaveBeenCalledWith(
			expect.objectContaining( { detail: 0 } ),
			props.record.id
		);
		expect( props.onSelect ).toHaveBeenCalledWith( props.record );
	} );

	it( 'forwards pointer clicks to cancel a pending focus request', () => {
		const { container, props } = renderRow();
		fireEvent.click( container.querySelector( '.cortext-sidebar__title' ), {
			detail: 1,
		} );

		expect( mockRequestFromActivation ).toHaveBeenCalledWith(
			expect.objectContaining( { detail: 1 } ),
			props.record.id
		);
		expect( props.onSelect ).toHaveBeenCalledWith( props.record );
	} );

	it( 'stops activation keys at the title but lets other shortcuts bubble', () => {
		const keyDown = jest.fn();
		const { container } = renderRow( {}, { onKeyDown: keyDown } );
		const title = container.querySelector( '.cortext-sidebar__title' );

		fireEvent.keyDown( title, { key: 'Enter' } );
		expect( keyDown ).not.toHaveBeenCalled();

		fireEvent.keyDown( title, { key: '\\', metaKey: true } );
		expect( keyDown ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'adds is-selected when the predicate matches', () => {
		const { container } = renderRow( { isSelected: true } );
		expect(
			container.querySelector( '.cortext-sidebar__row' )
		).toHaveClass( 'is-selected' );
	} );

	it( 'adds is-dragging when draggedId matches', () => {
		const { container } = renderRow( { draggedId: 1 } );
		expect(
			container.querySelector( '.cortext-sidebar__row' )
		).toHaveClass( 'is-dragging' );
	} );

	it( 'adds is-drop-inside when activeDrop targets this row', () => {
		const { container } = renderRow( {
			activeDrop: { zone: 'inside', targetId: 1 },
		} );
		expect(
			container.querySelector( '.cortext-sidebar__row' )
		).toHaveClass( 'is-drop-inside' );
	} );

	it( 'enters rename mode and consumes autoRenameId when it matches', () => {
		const { props } = renderRow( { autoRenameId: 1 } );
		const input = screen.getByRole( 'textbox', { name: 'Document title' } );
		expect( input ).toHaveFocus();
		expect( input.selectionStart ).toBe( 0 );
		expect( input.selectionEnd ).toBe( input.value.length );
		expect( props.onAutoRenameConsumed ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'calls onSetHome with the record from the menu', () => {
		const { container, props } = renderRow();
		fireEvent.click( container.querySelector( '.cortext-sidebar__menu' ) );
		fireEvent.click(
			screen.getByRole( 'menuitem', { name: 'Set as home' } )
		);
		expect( props.onSetHome ).toHaveBeenCalledWith( props.record );
	} );

	it( 'calls onToggleFavorite with the record from the menu', () => {
		const { container, props } = renderRow();
		fireEvent.click( container.querySelector( '.cortext-sidebar__menu' ) );
		fireEvent.click(
			screen.getByRole( 'menuitem', { name: 'Add to favorites' } )
		);
		expect( props.onToggleFavorite ).toHaveBeenCalledWith( props.record );
		expect( props.onSelect ).not.toHaveBeenCalled();
	} );

	it( 'renders a remove-favorite action when the row is favorited', () => {
		const { container } = renderRow( { isFavorite: true } );
		fireEvent.click( container.querySelector( '.cortext-sidebar__menu' ) );
		expect(
			screen.getByRole( 'menuitem', {
				name: 'Remove from favorites',
			} )
		).toBeTruthy();
	} );

	it( 'invokes the document layer duplicate action from the menu', () => {
		const { container, props } = renderRow();
		fireEvent.click( container.querySelector( '.cortext-sidebar__menu' ) );
		fireEvent.click(
			screen.getByRole( 'menuitem', { name: 'Duplicate' } )
		);
		expect( mockDuplicate ).toHaveBeenCalledWith( props.record );
	} );

	it( 'invokes the document layer trash action from the menu', () => {
		const { container, props } = renderRow();
		expect(
			container.querySelector( '[data-cortext-document-id="1"]' )
		).toBeInTheDocument();
		fireEvent.click( container.querySelector( '.cortext-sidebar__menu' ) );
		fireEvent.click(
			screen.getByRole( 'menuitem', { name: 'Move to Trash' } )
		);
		expect( mockTrash ).toHaveBeenCalledWith( props.record );
	} );

	it( 'invokes the document layer archive action before Trash', () => {
		const { container, props } = renderRow();
		fireEvent.click( container.querySelector( '.cortext-sidebar__menu' ) );
		const items = screen.getAllByRole( 'menuitem' );
		const archiveItem = screen.getByRole( 'menuitem', { name: 'Archive' } );
		const trashItem = screen.getByRole( 'menuitem', {
			name: 'Move to Trash',
		} );

		expect( items.indexOf( archiveItem ) ).toBeLessThan(
			items.indexOf( trashItem )
		);
		fireEvent.click( archiveItem );
		expect( mockArchive ).toHaveBeenCalledWith( props.record );
	} );

	it( 'leaves a failed move to Trash to the snackbar the action shows', async () => {
		mockTrash.mockRejectedValueOnce( new Error( 'Trash failed.' ) );
		const { container } = renderRow();
		fireEvent.click( container.querySelector( '.cortext-sidebar__menu' ) );
		fireEvent.click(
			screen.getByRole( 'menuitem', { name: 'Move to Trash' } )
		);

		await waitFor( () => expect( mockTrash ).toHaveBeenCalled() );
		expect( select( noticesStore ).getNotices() ).toEqual( [] );
	} );

	it( 'leaves a failed archive to the snackbar the action shows', async () => {
		mockArchive.mockRejectedValueOnce( new Error( 'Archive failed.' ) );
		const { container } = renderRow();
		fireEvent.click( container.querySelector( '.cortext-sidebar__menu' ) );
		fireEvent.click( screen.getByRole( 'menuitem', { name: 'Archive' } ) );

		await waitFor( () => expect( mockArchive ).toHaveBeenCalled() );
		expect( select( noticesStore ).getNotices() ).toEqual( [] );
	} );

	it( 'invokes the document layer rename action when the inline editor commits', () => {
		const { container, props } = renderRow( { autoRenameId: 1 } );
		const input = container.querySelector(
			'.cortext-sidebar__rename input'
		);
		fireEvent.change( input, { target: { value: 'Renamed' } } );
		fireEvent.keyDown( input, { key: 'Enter' } );
		expect( mockRename ).toHaveBeenCalledWith( props.record, 'Renamed' );
	} );

	it( 'renames a title with symbols as the person reads it', () => {
		const title = {
			raw: 'R&amp;D: a &lt; b',
			rendered: 'R&#038;D: a &lt; b',
		};
		const { props } = renderRow( {
			record: makePage( { title } ),
			autoRenameId: 1,
		} );
		const input = screen.getByRole( 'textbox', { name: 'Document title' } );
		expect( input ).toHaveValue( 'R&D: a < b' );
		fireEvent.change( input, { target: { value: 'R&D: a < c' } } );
		fireEvent.keyDown( input, { key: 'Enter' } );
		expect( mockRename ).toHaveBeenCalledWith(
			props.record,
			'R&amp;D: a &lt; c'
		);
	} );

	it( 'saves nothing when a title with symbols stays the same', () => {
		renderRow( {
			record: makePage( {
				title: { raw: 'R&amp;D', rendered: 'R&amp;D' },
			} ),
			autoRenameId: 1,
		} );
		const input = screen.getByRole( 'textbox', { name: 'Document title' } );
		fireEvent.keyDown( input, { key: 'Enter' } );
		expect( mockRename ).not.toHaveBeenCalled();
	} );

	it( 'moves on to the document when Enter names a new one', () => {
		renderRow( { autoRenameId: 1 } );
		const input = screen.getByRole( 'textbox', { name: 'Document title' } );
		fireEvent.change( input, { target: { value: ' Trip to Lisbon ' } } );
		fireEvent.keyDown( input, { key: 'Enter' } );
		expect( mockRequestForDocument ).toHaveBeenCalledWith(
			1,
			'Trip to Lisbon'
		);
	} );

	it( 'stays out of the document when the new name is left with Escape', () => {
		renderRow( { autoRenameId: 1 } );
		const input = screen.getByRole( 'textbox', { name: 'Document title' } );
		fireEvent.keyDown( input, { key: 'Escape' } );
		expect( mockRequestForDocument ).not.toHaveBeenCalled();
	} );

	it( 'stays out of the document when Enter renames an existing one', () => {
		const { container } = renderRow();
		fireEvent.click( container.querySelector( '.cortext-sidebar__menu' ) );
		fireEvent.click( screen.getByRole( 'menuitem', { name: /^Rename/ } ) );
		const input = screen.getByRole( 'textbox', { name: 'Document title' } );
		fireEvent.change( input, { target: { value: 'Renamed' } } );
		fireEvent.keyDown( input, { key: 'Enter' } );
		expect( mockRename ).toHaveBeenCalled();
		expect( mockRequestForDocument ).not.toHaveBeenCalled();
	} );

	it( 'keeps renaming when Enter or Escape belong to an input method', () => {
		renderRow( { autoRenameId: 1 } );
		const input = screen.getByRole( 'textbox', { name: 'Document title' } );
		fireEvent.change( input, { target: { value: 'にほん' } } );
		fireEvent.keyDown( input, { key: 'Enter', isComposing: true } );
		fireEvent.keyDown( input, { key: 'Escape', isComposing: true } );
		expect( mockRename ).not.toHaveBeenCalled();
		expect( input ).toBeInTheDocument();
	} );

	it( 'cancels inline rename on Escape without calling rename', () => {
		const { container } = renderRow( { autoRenameId: 1 } );
		const input = container.querySelector(
			'.cortext-sidebar__rename input'
		);
		fireEvent.change( input, { target: { value: 'Renamed' } } );
		fireEvent.keyDown( input, { key: 'Escape' } );
		expect( mockRename ).not.toHaveBeenCalled();
		expect(
			container.querySelector( '.cortext-sidebar__rename input' )
		).toBeNull();
	} );

	it( 'renders child rows recursively for hierarchical records', () => {
		const child = makePage( {
			id: 2,
			title: { rendered: 'Child', raw: 'Child' },
		} );
		const { container } = renderRow( {
			childNodes: [ { page: child, children: [] } ],
			expandedIds: new Set( [ 1 ] ),
		} );
		// Two rows total: root + child.
		expect(
			container.querySelectorAll( '.cortext-sidebar__row' )
		).toHaveLength( 2 );
		expect( screen.getByText( 'Child' ) ).toBeInTheDocument();
	} );

	it( 'shows the next-page button when a child branch has more rows', () => {
		const child = makePage( {
			id: 2,
			title: { rendered: 'Child', raw: 'Child' },
		} );
		const { props } = renderRow( {
			childNodes: [ { page: child, children: [] } ],
			childBranch: {
				records: [ child ],
				page: 1,
				total: 150,
				totalPages: 2,
				isLoading: false,
				hasResolved: true,
				error: null,
			},
			expandedIds: new Set( [ 1 ] ),
		} );

		fireEvent.click( screen.getByRole( 'button', { name: 'Show more' } ) );

		expect( props.onLoadMore ).toHaveBeenCalledWith( 1 );
	} );
} );

describe( 'DocumentRow (leaf mode)', () => {
	it( 'renders only the chevron placeholder', () => {
		const { container } = renderRow( { record: makeRow() } );
		expect(
			container.querySelector( '.cortext-sidebar__chevron--placeholder' )
		).toBeTruthy();
		expect(
			container.querySelectorAll(
				'.cortext-sidebar__chevron:not(.cortext-sidebar__chevron--placeholder)'
			)
		).toHaveLength( 0 );
	} );

	it( 'exposes only before/after drop zones', () => {
		const { container } = renderRow( { record: makeRow() } );
		expect(
			container.querySelectorAll( '.cortext-sidebar__drop-zone' )
		).toHaveLength( 2 );
		expect(
			container.querySelector( '.cortext-sidebar__drop-zone--inside' )
		).toBeNull();
		expect(
			container.querySelector( '.cortext-sidebar__drop-zone--before' )
		).toBeTruthy();
		expect(
			container.querySelector( '.cortext-sidebar__drop-zone--after' )
		).toBeTruthy();
	} );

	it( 'omits the add-child button', () => {
		const { container } = renderRow( { record: makeRow() } );
		expect(
			container.querySelector( '.cortext-sidebar__add-child' )
		).toBeNull();
	} );

	it( 'does not show the child collection action for rows', () => {
		const { container } = renderRow( { record: makeRow() } );
		fireEvent.click( container.querySelector( '.cortext-sidebar__menu' ) );
		expect(
			screen.queryByRole( 'menuitem', {
				name: 'Add collection inside',
			} )
		).toBeNull();
	} );

	it( 'uses the leaf-specific trash menu label', () => {
		const { container, props } = renderRow( {
			record: makeRow(),
		} );
		fireEvent.click( container.querySelector( '.cortext-sidebar__menu' ) );
		fireEvent.click(
			screen.getByRole( 'menuitem', { name: 'Move to Trash' } )
		);
		expect( mockTrash ).toHaveBeenCalledWith( props.record );
	} );

	it( 'does not render child rows even when childNodes are passed', () => {
		// Leaves never render child branches. Ignore passed nodes so stale tree
		// data cannot show rows under a collection.
		const stray = makeRow( {
			id: 8,
			title: { rendered: 'Stray', raw: 'Stray' },
		} );
		const { container } = renderRow( {
			record: makeRow(),
			childNodes: [ { page: stray, children: [] } ],
			expandedIds: new Set( [ 7 ] ),
		} );
		expect(
			container.querySelectorAll( '.cortext-sidebar__row' )
		).toHaveLength( 1 );
		expect( screen.queryByText( 'Stray' ) ).toBeNull();
	} );

	it( 'enters rename mode when autoRenameId matches', () => {
		const { container, props } = renderRow( {
			record: makeRow(),
			autoRenameId: 7,
		} );
		const input = container.querySelector(
			'.cortext-sidebar__rename input'
		);
		expect( input ).toBeTruthy();
		expect( input.value ).toBe( 'Books' );
		expect( props.onAutoRenameConsumed ).toHaveBeenCalled();

		fireEvent.change( input, { target: { value: 'Albums' } } );
		fireEvent.keyDown( input, { key: 'Enter' } );
		expect( mockRename ).toHaveBeenCalledWith( props.record, 'Albums' );
	} );
} );
