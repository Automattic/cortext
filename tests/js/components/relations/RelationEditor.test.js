import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from '@testing-library/react';

const mockCreateRowDocument = jest.fn();
jest.mock( '../../../../src/documents/actions', () => ( {
	...jest.requireActual( '../../../../src/documents/actions' ),
	useCreateRowDocument: () => mockCreateRowDocument,
} ) );
jest.mock( '../../../../src/hooks/useCollectionRows', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );
jest.mock( '../../../../src/hooks/useCollectionRowsByIds', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

// Keep debounce out of most picker tests. Mocking the hook lets Popover keep
// its real positioning effects without jest-console reporting act() noise.
jest.mock( '../../../../src/hooks/useDebouncedValue', () => ( {
	__esModule: true,
	default: jest.fn( ( value ) => value ),
} ) );

const mockTouchRecent = jest.fn();
jest.mock( '../../../../src/hooks/useRecents', () => ( {
	useRecents: () => ( { touchRecent: mockTouchRecent } ),
} ) );

import RelationEditor from '../../../../src/components/relations/RelationEditor';
import useCollectionRows from '../../../../src/hooks/useCollectionRows';
import useCollectionRowsByIds from '../../../../src/hooks/useCollectionRowsByIds';
import useDebouncedValue from '../../../../src/hooks/useDebouncedValue';

function mockRowsResponse( overrides = {} ) {
	useCollectionRows.mockReturnValue( {
		data: [],
		collection: null,
		paginationInfo: { totalItems: 0, totalPages: 1 },
		isLoading: false,
		refresh: jest.fn(),
		...overrides,
	} );
}

async function flushPopoverEffects() {
	// Popover schedules positioning work after render. Flush it before the
	// test ends so act() warnings stay quiet.
	await act( async () => {} );
}

beforeEach( () => {
	mockCreateRowDocument.mockReset();
	mockTouchRecent.mockReset();
	useDebouncedValue.mockImplementation( ( value ) => value );
	mockRowsResponse();
	useCollectionRowsByIds.mockReturnValue( {
		rows: [],
		isLoading: false,
		error: null,
	} );
} );

describe( 'RelationEditor', () => {
	it( 'queries the rows endpoint in server mode (no forceClient)', async () => {
		mockRowsResponse( {
			data: [ { id: 22, title: { raw: 'Ada Lovelace' } } ],
			collection: { title: { raw: 'People' } },
		} );

		render(
			<RelationEditor
				value={ [] }
				relation={ { targetCollectionId: 9, multiple: true } }
				onSave={ jest.fn() }
				onCancel={ jest.fn() }
				label="Assignee"
			/>
		);

		expect( useCollectionRows ).toHaveBeenCalled();
		const lastCall = useCollectionRows.mock.calls.at( -1 );
		// Args: (collectionId, view, fields). No fourth arg means server mode.
		expect( lastCall[ 0 ] ).toBe( 9 );
		expect( lastCall[ 1 ] ).toEqual(
			expect.objectContaining( {
				type: 'table',
				page: 1,
				search: '',
				perPage: 25,
			} )
		);
		expect( lastCall[ 3 ] ).toBeUndefined();
		await flushPopoverEffects();
	} );

	it( 'saves the selected target row id when a row is clicked', async () => {
		mockRowsResponse( {
			data: [
				{ id: 22, title: { raw: 'Ada Lovelace' } },
				{ id: 33, title: { raw: 'Grace Hopper' } },
			],
		} );
		const onSave = jest.fn().mockResolvedValue( true );

		render(
			<RelationEditor
				value={ [] }
				relation={ { targetCollectionId: 9, multiple: true } }
				onSave={ onSave }
				onCancel={ jest.fn() }
				label="Assignee"
			/>
		);

		fireEvent.click( screen.getByText( 'Ada Lovelace' ) );

		await waitFor( () => expect( onSave ).toHaveBeenCalledWith( [ 22 ] ) );
	} );

	it( 'keeps the first pick when a second comes before its save returns', async () => {
		mockRowsResponse( {
			data: [
				{ id: 22, title: { raw: 'Ada Lovelace' } },
				{ id: 33, title: { raw: 'Grace Hopper' } },
			],
		} );
		const saves = [];
		const onSave = jest.fn(
			() => new Promise( ( resolve ) => saves.push( resolve ) )
		);

		render(
			<RelationEditor
				value={ [] }
				relation={ { targetCollectionId: 9, multiple: true } }
				onSave={ onSave }
				onCancel={ jest.fn() }
				label="Assignee"
			/>
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Ada Lovelace' } )
		);
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Grace Hopper' } )
		);

		expect( onSave ).toHaveBeenNthCalledWith( 1, [ 22 ] );
		expect( onSave ).toHaveBeenNthCalledWith( 2, [ 22, 33 ] );
		await act( async () =>
			saves.forEach( ( resolve ) => resolve( true ) )
		);
	} );

	it( 'keeps a single relation open when its save fails', async () => {
		mockRowsResponse( {
			data: [ { id: 22, title: { raw: 'Ada Lovelace' } } ],
		} );
		const onSave = jest.fn().mockResolvedValue( false );
		const onCancel = jest.fn();

		render(
			<RelationEditor
				value={ [] }
				relation={ { targetCollectionId: 9, multiple: false } }
				onSave={ onSave }
				onCancel={ onCancel }
				label="Assignee"
			/>
		);

		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Ada Lovelace' } )
			)
		);

		expect( onSave ).toHaveBeenCalledWith( [ 22 ] );
		expect( onCancel ).not.toHaveBeenCalled();
		// The failed pick goes back to the available list.
		expect(
			screen.getByRole( 'button', { name: 'Ada Lovelace' } )
		).toBeInTheDocument();
		await flushPopoverEffects();
	} );

	it( 'sends the search term to the server view', async () => {
		render(
			<RelationEditor
				value={ [] }
				relation={ { targetCollectionId: 9, multiple: true } }
				onSave={ jest.fn() }
				onCancel={ jest.fn() }
				label="Assignee"
			/>
		);

		fireEvent.change( screen.getByLabelText( 'Search' ), {
			target: { value: 'abc' },
		} );

		const view = useCollectionRows.mock.calls.at( -1 )[ 1 ];
		expect( view.search ).toBe( 'abc' );
		// Page resets to 1 whenever the effective search changes.
		expect( view.page ).toBe( 1 );
		await flushPopoverEffects();
	} );

	it( 'does not fetch labels by id when the value already has titles', async () => {
		render(
			<RelationEditor
				value={ [ { id: 22, title: { raw: 'Ada Lovelace' } } ] }
				relation={ { targetCollectionId: 9, multiple: true } }
				onSave={ jest.fn() }
				onCancel={ jest.fn() }
				label="Assignee"
			/>
		);

		const lastCall = useCollectionRowsByIds.mock.calls.at( -1 );
		expect( lastCall[ 0 ] ).toBe( 9 );
		expect( lastCall[ 1 ] ).toEqual( [] );
		await flushPopoverEffects();
	} );

	it( 'fetches labels by id when the value carries only ids', async () => {
		render(
			<RelationEditor
				value={ [ { id: 22 }, { id: 33 } ] }
				relation={ { targetCollectionId: 9, multiple: true } }
				onSave={ jest.fn() }
				onCancel={ jest.fn() }
				label="Assignee"
			/>
		);

		const lastCall = useCollectionRowsByIds.mock.calls.at( -1 );
		expect( lastCall[ 0 ] ).toBe( 9 );
		expect( lastCall[ 1 ] ).toEqual( [ 22, 33 ] );
		await flushPopoverEffects();
	} );

	it( 'shows by-id labels for selected rows', async () => {
		useCollectionRowsByIds.mockReturnValue( {
			rows: [ { id: 22, title: { raw: 'Ada Lovelace' } } ],
			isLoading: false,
			error: null,
		} );

		render(
			<RelationEditor
				value={ [ { id: 22 } ] }
				relation={ { targetCollectionId: 9, multiple: true } }
				onSave={ jest.fn() }
				onCancel={ jest.fn() }
				label="Assignee"
			/>
		);

		// At least one pill should show the title, not the `#22` fallback.
		expect( screen.getAllByText( 'Ada Lovelace' ).length ).toBeGreaterThan(
			0
		);
		await flushPopoverEffects();
	} );

	it( 'shows the document icon in selected toggle chips', async () => {
		useCollectionRowsByIds.mockReturnValue( {
			rows: [
				{
					id: 22,
					title: { raw: 'Ada Lovelace' },
					// The picker knows its documents as whole rows.
					meta: {
						cortext_document_icon: '{"type":"emoji","value":"🚀"}',
					},
				},
			],
			isLoading: false,
			error: null,
		} );

		const { container } = render(
			<RelationEditor
				value={ [ { id: 22 } ] }
				relation={ { targetCollectionId: 9, multiple: true } }
				onSave={ jest.fn() }
				onCancel={ jest.fn() }
				label="Assignee"
				defaultOpen={ false }
			/>
		);

		const chip = container.querySelector(
			'.cortext-relation-edit__toggle-ref'
		);
		expect(
			chip.querySelector( '.cortext-relation-icon' )
		).toHaveTextContent( '🚀' );
		expect(
			chip.querySelector( '.cortext-relation-ref__title' )
		).toHaveTextContent( 'Ada Lovelace' );
		await flushPopoverEffects();
	} );

	it( 'mutes archived toggle chips and describes them on the toggle', async () => {
		const { container } = render(
			<RelationEditor
				value={ [
					{
						id: 22,
						title: { raw: 'Ada Lovelace' },
						status: 'crtxt_archived',
					},
					{
						id: 23,
						title: { raw: 'Alan Turing' },
						status: 'private',
					},
				] }
				relation={ { targetCollectionId: 9, multiple: true } }
				onSave={ jest.fn() }
				onCancel={ jest.fn() }
				label="Assignee"
				defaultOpen={ false }
			/>
		);

		const chips = container.querySelectorAll(
			'.cortext-relation-edit__toggle-ref'
		);
		expect( chips[ 0 ] ).toHaveClass(
			'cortext-relation-edit__toggle-ref--archived'
		);
		expect( chips[ 0 ] ).toHaveAttribute( 'title', 'Archived' );
		expect( chips[ 1 ] ).not.toHaveClass(
			'cortext-relation-edit__toggle-ref--archived'
		);
		expect(
			screen.getByRole( 'button', { name: 'Assignee' } )
		).toHaveAccessibleDescription( 'Ada Lovelace (archived) Alan Turing' );
		await flushPopoverEffects();
	} );

	it( 'hides create while the debounced search has not caught up', async () => {
		// Pin the debounced value so search ('New Row') stays unsettled.
		useDebouncedValue.mockImplementation( () => '' );

		render(
			<RelationEditor
				value={ [] }
				relation={ { targetCollectionId: 9, multiple: true } }
				onSave={ jest.fn() }
				onCancel={ jest.fn() }
				label="Assignee"
			/>
		);

		fireEvent.change( screen.getByLabelText( 'Search' ), {
			target: { value: 'New Row' },
		} );

		expect(
			screen.queryByRole( 'button', {
				name: 'Create “New Row”',
			} )
		).toBeNull();
		await flushPopoverEffects();
	} );

	it( 'hides create when an exact-title match exists in results', async () => {
		mockRowsResponse( {
			data: [ { id: 5, title: { raw: 'Exact Match' } } ],
		} );

		render(
			<RelationEditor
				value={ [] }
				relation={ { targetCollectionId: 9, multiple: true } }
				onSave={ jest.fn() }
				onCancel={ jest.fn() }
				label="Assignee"
			/>
		);

		fireEvent.change( screen.getByLabelText( 'Search' ), {
			target: { value: 'Exact Match' },
		} );

		expect(
			screen.queryByRole( 'button', {
				name: 'Create “Exact Match”',
			} )
		).toBeNull();
		await flushPopoverEffects();
	} );

	it( 'preserves accumulated rows while a new fetch is in flight', async () => {
		mockRowsResponse( {
			data: [
				{ id: 1, title: { raw: 'Alpha' } },
				{ id: 2, title: { raw: 'Beta' } },
			],
			paginationInfo: { totalItems: 2, totalPages: 1 },
			isLoading: false,
		} );

		const { rerender } = render(
			<RelationEditor
				value={ [] }
				relation={ { targetCollectionId: 9, multiple: true } }
				onSave={ jest.fn() }
				onCancel={ jest.fn() }
				label="Assignee"
			/>
		);

		expect( screen.getByText( 'Alpha' ) ).toBeInTheDocument();
		expect( screen.getByText( 'Beta' ) ).toBeInTheDocument();

		// During a search change, useCollectionRows can return stale data while
		// loading. The visible list should keep the last settled rows.
		mockRowsResponse( {
			data: [ { id: 99, title: { raw: 'Stale' } } ],
			paginationInfo: { totalItems: 1, totalPages: 1 },
			isLoading: true,
		} );

		rerender(
			<RelationEditor
				value={ [] }
				relation={ { targetCollectionId: 9, multiple: true } }
				onSave={ jest.fn() }
				onCancel={ jest.fn() }
				label="Assignee"
			/>
		);

		expect( screen.getByText( 'Alpha' ) ).toBeInTheDocument();
		expect( screen.getByText( 'Beta' ) ).toBeInTheDocument();
		expect( screen.queryByText( 'Stale' ) ).toBeNull();
		await flushPopoverEffects();
	} );

	it( 'creates a missing target row from the relation picker', async () => {
		const refreshTargetRows = jest.fn();
		mockRowsResponse( {
			collection: { title: { raw: 'People' } },
			refresh: refreshTargetRows,
		} );
		mockCreateRowDocument.mockResolvedValue( {
			id: 44,
			title: { raw: 'New Ada' },
		} );
		const onSave = jest.fn().mockResolvedValue( true );

		render(
			<RelationEditor
				value={ [] }
				relation={ { targetCollectionId: 9, multiple: true } }
				onSave={ onSave }
				onCancel={ jest.fn() }
				label="Assignee"
			/>
		);

		fireEvent.change( screen.getByLabelText( 'Search' ), {
			target: { value: 'New Ada' },
		} );

		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Create “New Ada”',
			} )
		);

		await waitFor( () =>
			expect( mockCreateRowDocument ).toHaveBeenCalledWith( {
				title: 'New Ada',
				collectionId: 9,
			} )
		);
		await waitFor( () => expect( onSave ).toHaveBeenCalledWith( [ 44 ] ) );
		expect( mockTouchRecent ).toHaveBeenCalledWith( {
			id: 44,
			collectionId: 9,
		} );
		expect( refreshTargetRows ).toHaveBeenCalled();
		await flushPopoverEffects();
	} );

	function renderPicker( onSave ) {
		render(
			<RelationEditor
				value={ [] }
				relation={ { targetCollectionId: 9, multiple: true } }
				onSave={ onSave }
				onCancel={ jest.fn() }
				label="Assignee"
			/>
		);
		const search = screen.getByLabelText( 'Search' );
		return ( text ) => {
			fireEvent.change( search, { target: { value: text } } );
			fireEvent.keyDown( search, { key: 'Enter' } );
		};
	}

	it( 'links the first match on Enter', async () => {
		mockRowsResponse( {
			data: [
				{ id: 22, title: { raw: 'Ada Lovelace' } },
				{ id: 33, title: { raw: 'Ada Byron' } },
			],
		} );
		const onSave = jest.fn().mockResolvedValue( true );
		renderPicker( onSave )( 'Ada' );

		await waitFor( () => expect( onSave ).toHaveBeenCalledWith( [ 22 ] ) );
		await flushPopoverEffects();
	} );

	it( 'creates what was typed on Enter when nothing matches', async () => {
		mockRowsResponse( { collection: { title: { raw: 'People' } } } );
		mockCreateRowDocument.mockResolvedValue( {
			id: 44,
			title: { raw: 'New Ada' },
		} );
		const onSave = jest.fn().mockResolvedValue( true );
		renderPicker( onSave )( 'New Ada' );

		await waitFor( () =>
			expect( mockCreateRowDocument ).toHaveBeenCalledWith( {
				title: 'New Ada',
				collectionId: 9,
			} )
		);
		await waitFor( () => expect( onSave ).toHaveBeenCalledWith( [ 44 ] ) );
		await flushPopoverEffects();
	} );

	it( 'ignores Enter until the search has caught up', async () => {
		useDebouncedValue.mockImplementation( () => '' );
		mockRowsResponse( {
			data: [ { id: 22, title: { raw: 'Ada Lovelace' } } ],
		} );
		const onSave = jest.fn().mockResolvedValue( true );
		renderPicker( onSave )( 'Grace' );

		await flushPopoverEffects();
		expect( onSave ).not.toHaveBeenCalled();
		expect( mockCreateRowDocument ).not.toHaveBeenCalled();
	} );

	it( 'keeps the picker open and shows the error when row creation fails', async () => {
		const refreshTargetRows = jest.fn();
		mockRowsResponse( { refresh: refreshTargetRows } );
		mockCreateRowDocument.mockRejectedValue(
			new Error( 'The row could not be saved.' )
		);
		const onSave = jest.fn();

		render(
			<RelationEditor
				value={ [] }
				relation={ { targetCollectionId: 9, multiple: false } }
				onSave={ onSave }
				onCancel={ jest.fn() }
				label="Assignee"
			/>
		);

		fireEvent.change( screen.getByLabelText( 'Search' ), {
			target: { value: 'New Ada' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Create “New Ada”',
			} )
		);

		expect(
			await screen.findByText( 'The row could not be saved.' )
		).toBeInTheDocument();
		expect( onSave ).not.toHaveBeenCalled();
		expect( mockTouchRecent ).not.toHaveBeenCalled();
		expect( refreshTargetRows ).not.toHaveBeenCalled();
		await flushPopoverEffects();
	} );

	it( 'cancels once when its own trigger closes it', async () => {
		const onCancel = jest.fn();
		render(
			<RelationEditor
				value={ [] }
				relation={ { targetCollectionId: 9, multiple: true } }
				onSave={ jest.fn() }
				onCancel={ onCancel }
				label="Assignee"
			/>
		);

		fireEvent.click( screen.getByRole( 'button', { name: 'Assignee' } ) );

		expect( onCancel ).toHaveBeenCalledTimes( 1 );
		await flushPopoverEffects();
	} );

	it( 'cancels once when Escape closes it', async () => {
		const onCancel = jest.fn();
		render(
			<RelationEditor
				value={ [] }
				relation={ { targetCollectionId: 9, multiple: true } }
				onSave={ jest.fn() }
				onCancel={ onCancel }
				label="Assignee"
			/>
		);

		fireEvent.keyDown( screen.getByRole( 'searchbox' ), { key: 'Escape' } );

		expect( onCancel ).toHaveBeenCalledTimes( 1 );
		await flushPopoverEffects();
	} );
} );
