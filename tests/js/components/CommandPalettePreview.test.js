import { act, render, screen } from '@testing-library/react';

const mockUseEntityRecord = jest.fn();
const mockDocumentRecord = jest.fn();
const mockHasEntityRecord = jest.fn();
const mockGetEntityRecords = jest.fn();
const mockBlockPreview = jest.fn();
const mockParse = jest.fn();
const mockSnapshots = jest.fn();

jest.mock( '@wordpress/core-data', () => ( {
	store: { name: 'core' },
	useEntityRecord: ( ...args ) => mockUseEntityRecord( ...args ),
} ) );

// The document record comes through `useSelect`; `mockDocumentRecord` returns
// `{ record, hasResolved }` for the selector arguments.
const mockRegistry = {
	select: () => ( {
		hasEntityRecord: ( ...args ) => mockHasEntityRecord( ...args ),
	} ),
	resolveSelect: () => ( {
		getEntityRecords: ( ...args ) => mockGetEntityRecords( ...args ),
	} ),
};

jest.mock( '@wordpress/data', () => ( {
	useRegistry: () => mockRegistry,
	useSelect: ( mapSelect ) =>
		mapSelect( () => ( {
			getEntityRecord: ( ...args ) =>
				mockDocumentRecord( ...args ).record,
			hasFinishedResolution: ( selector, args ) =>
				mockDocumentRecord( ...args ).hasResolved,
		} ) ),
} ) );

jest.mock( '../../../src/lock-unlock', () => ( {
	unlock: ( apis ) => apis,
} ) );

jest.mock( '@wordpress/block-editor', () => ( {
	BlockContextProvider: ( { children } ) => children,
	BlockPreview: ( props ) => {
		mockBlockPreview( props );
		return <div data-testid="block-preview" />;
	},
	privateApis: {
		ExperimentalBlockEditorProvider: ( { children } ) => children,
	},
} ) );

jest.mock( '@wordpress/blocks', () => ( {
	parse: ( ...args ) => mockParse( ...args ),
} ) );

jest.mock( '@wordpress/date', () => ( {
	dateI18n: ( format, value ) => `date(${ value })`,
	getSettings: () => ( { formats: { date: 'F j, Y' } } ),
} ) );

// A row with property references gets the snapshots `mockSnapshots` returns.
jest.mock( '../../../src/components/initEditor', () => ( {
	__esModule: true,
	getEditorSettings: () => ( { styles: [] } ),
	selectRowPropertySnapshots: ( select, blocks, postId ) =>
		mockSnapshots( postId ),
	propertySnapshotsSignature: ( snapshots ) => [ ...snapshots.keys() ].join(),
	withPropertySnapshots: ( blocks, snapshots ) =>
		blocks.map( ( entry ) => ( {
			...entry,
			attributes: { content: snapshots.get( '12' ).text },
		} ) ),
} ) );

jest.mock( '../../../src/components/DocumentIcon', () => () => null );

const mockPreviewTable = jest.fn();
const mockPreviewProperties = jest.fn();
jest.mock( '../../../src/components/CommandPalettePreviewData', () => ( {
	PreviewTable: ( props ) => {
		mockPreviewTable( props );
		return <div data-testid="preview-table" />;
	},
	PreviewProperties: ( props ) => {
		mockPreviewProperties( props );
		return <div data-testid="preview-properties" />;
	},
	blockView: ( attributes ) => ( { from: attributes.collectionId } ),
	previewPropertiesArgs: ( collectionId, rowId ) => ( {
		properties: [ collectionId, rowId ],
	} ),
	previewTableArgs: ( collectionId, view ) => ( {
		table: collectionId,
		view,
	} ),
} ) );

const mockPreloadPreviewRows = jest.fn();
jest.mock( '../../../src/hooks/usePreviewRows', () => ( {
	FETCH_DELAY_MS: 80,
	preloadPreviewRows: ( args ) => mockPreloadPreviewRows( args ),
} ) );

import CommandPalettePreview, {
	previewRowsRequests,
	previewSegments,
	stripPreviewBlocks,
} from '../../../src/components/CommandPalettePreview';

const PAGE_DOC = { id: 42, title: 'Roadmap', path: 'roadmap-42' };

function block( name, innerBlocks = [], attributes = {} ) {
	return { name, attributes, innerBlocks };
}

function table( collectionId, attributes = {} ) {
	return block( 'cortext/data-view', [], { collectionId, ...attributes } );
}

function recordFor( id, extra = {} ) {
	return {
		record: {
			id,
			content: { raw: 'blocks' },
			modified: '2026-03-04T10:00:00',
			...extra,
		},
		hasResolved: true,
	};
}

// Wait for the dynamically imported editor chunk before checking the body.
async function renderPreview( doc = PAGE_DOC, documents ) {
	let result;
	await act( async () => {
		result = render(
			<CommandPalettePreview doc={ doc } documents={ documents } />
		);
	} );
	return result;
}

beforeEach( () => {
	jest.useFakeTimers();
	mockUseEntityRecord.mockReset();
	mockUseEntityRecord.mockReturnValue( { record: null, hasResolved: false } );
	mockDocumentRecord.mockReset();
	mockDocumentRecord.mockReturnValue( { record: null, hasResolved: false } );
	mockHasEntityRecord.mockReset();
	mockHasEntityRecord.mockReturnValue( false );
	mockGetEntityRecords.mockReset();
	mockGetEntityRecords.mockResolvedValue( [] );
	mockBlockPreview.mockReset();
	mockParse.mockReset();
	mockParse.mockReturnValue( [ block( 'core/paragraph' ) ] );
	mockSnapshots.mockReset();
	mockSnapshots.mockReturnValue( new Map() );
	mockPreviewTable.mockReset();
	mockPreviewProperties.mockReset();
	mockPreloadPreviewRows.mockReset();
} );

afterEach( () => {
	jest.useRealTimers();
} );

describe( 'stripPreviewBlocks', () => {
	it( 'removes header blocks recursively and tables nested in blocks', () => {
		const blocks = [
			block( 'core/post-title' ),
			block( 'cortext/document-icon' ),
			block( 'cortext/document-cover' ),
			block( 'cortext/document-properties' ),
			block( 'core/paragraph' ),
			table( 4 ),
			block( 'core/group', [ table( 5 ), block( 'core/heading' ) ] ),
		];

		expect( stripPreviewBlocks( blocks ) ).toEqual( [
			block( 'core/paragraph' ),
			table( 4 ),
			block( 'core/group', [ block( 'core/heading' ) ] ),
		] );
	} );
} );

describe( 'previewSegments', () => {
	it( 'splits blocks into stretches of text and the tables between them', () => {
		const segments = previewSegments( [
			block( 'core/paragraph' ),
			block( 'core/heading' ),
			table( 42 ),
			block( 'core/paragraph' ),
		] );

		expect( segments ).toEqual( [
			{
				type: 'blocks',
				blocks: [ block( 'core/paragraph' ), block( 'core/heading' ) ],
			},
			{
				type: 'table',
				collectionId: 42,
				attributes: { collectionId: 42 },
			},
			{ type: 'blocks', blocks: [ block( 'core/paragraph' ) ] },
		] );
	} );

	it( 'keeps at most two tables and three stretches', () => {
		expect(
			previewSegments( [ table( 1 ), table( 2 ), table( 3 ) ] ).map(
				( segment ) => segment.collectionId
			)
		).toEqual( [ 1, 2 ] );

		expect(
			previewSegments( [
				block( 'core/paragraph' ),
				table( 1 ),
				block( 'core/paragraph' ),
				table( 2 ),
				block( 'core/paragraph' ),
			] ).map( ( segment ) => segment.type )
		).toEqual( [ 'blocks', 'table', 'blocks' ] );
	} );

	it( 'skips a table that names no collection', () => {
		expect( previewSegments( [ table( 0 ) ] ) ).toEqual( [] );
	} );
} );

describe( 'previewRowsRequests', () => {
	it( "asks for a row's properties and the tables the list says it shows", () => {
		expect(
			previewRowsRequests( {
				id: 77,
				collection: { id: 4 },
				tables: [
					{ collectionId: 77 },
					{ collectionId: 9, view: { type: 'board' } },
				],
			} )
		).toEqual( [
			{ properties: [ 4, 77 ] },
			{ table: 77, view: null },
			{ table: 9, view: { from: 9 } },
		] );
	} );

	it( 'asks for nothing for a page without tables', () => {
		expect( previewRowsRequests( { id: 42 } ) ).toEqual( [] );
	} );
} );

describe( 'CommandPalettePreview', () => {
	it( 'uses the search result title and collection while the record loads', async () => {
		const { container } = await renderPreview( {
			id: 77,
			title: 'Ship the thing',
			path: 'ship-the-thing-77',
			collection: { id: 9, title: 'Projects', path: 'projects-9' },
		} );

		expect( screen.getByText( 'Ship the thing' ) ).toBeInTheDocument();
		expect( screen.getByText( 'in Projects' ) ).toBeInTheDocument();
		expect(
			container.querySelector( '[data-testid="block-preview"]' )
		).toBeNull();

		// Delay the skeleton so cached records do not flash a loading state.
		expect(
			container.querySelector(
				'.cortext-command-palette__preview-skeleton'
			)
		).toBeNull();

		act( () => {
			jest.advanceTimersByTime( 120 );
		} );

		expect(
			container.querySelector(
				'.cortext-command-palette__preview-skeleton'
			)
		).not.toBeNull();
	} );

	it( 'renders the filtered body and edit date after the record loads', async () => {
		mockDocumentRecord.mockReturnValue( recordFor( 42 ) );
		mockParse.mockReturnValue( [
			block( 'core/post-title' ),
			block( 'core/paragraph' ),
		] );

		await renderPreview();

		expect( screen.getByTestId( 'block-preview' ) ).toBeInTheDocument();
		expect(
			screen.getByText( 'Edited date(2026-03-04T10:00:00)' )
		).toBeInTheDocument();
		expect( mockBlockPreview ).toHaveBeenCalledWith(
			expect.objectContaining( { blocks: [ block( 'core/paragraph' ) ] } )
		);
	} );

	it( "shows a row's current property values instead of the saved ones", async () => {
		mockDocumentRecord.mockReturnValue( recordFor( 42 ) );
		mockSnapshots.mockReturnValue(
			new Map( [ [ '12', { text: 'Doing', empty: false } ] ] )
		);

		await renderPreview();

		expect( mockSnapshots ).toHaveBeenCalledWith( 42 );
		expect( mockBlockPreview ).toHaveBeenCalledWith(
			expect.objectContaining( {
				blocks: [
					{
						name: 'core/paragraph',
						attributes: { content: 'Doing' },
						innerBlocks: [],
					},
				],
			} )
		);
	} );

	it( 'renders at most 40 top-level blocks', async () => {
		mockDocumentRecord.mockReturnValue( recordFor( 42 ) );
		mockParse.mockReturnValue(
			Array.from( { length: 60 }, () => block( 'core/paragraph' ) )
		);

		await renderPreview();

		expect( mockBlockPreview.mock.calls[ 0 ][ 0 ].blocks ).toHaveLength(
			40
		);
	} );

	it( 'shows a table between the stretches of text around it', async () => {
		mockDocumentRecord.mockReturnValue( recordFor( 42 ) );
		mockParse.mockReturnValue( [
			block( 'core/paragraph' ),
			table( 9 ),
			block( 'core/heading' ),
		] );

		const { container } = await renderPreview();

		expect(
			Array.from(
				container.querySelectorAll( '[data-testid]' ),
				( node ) => node.dataset.testid
			)
		).toEqual( [ 'block-preview', 'preview-table', 'block-preview' ] );
		expect( mockPreviewTable ).toHaveBeenCalledWith( {
			collectionId: 9,
			attributes: { collectionId: 9 },
		} );
	} );

	it( "shows a collection's own table with the collection's views", async () => {
		mockDocumentRecord.mockReturnValue( recordFor( 42 ) );
		mockParse.mockReturnValue( [ table( 42 ) ] );

		await renderPreview();

		expect( mockPreviewTable ).toHaveBeenCalledWith( {
			collectionId: 42,
			attributes: null,
		} );
	} );

	it( "lists a row's properties, asked for alongside its content", async () => {
		await renderPreview( {
			id: 77,
			title: 'Ship the thing',
			path: 'ship-the-thing-77',
			collection: { id: 9, title: 'Projects', path: 'projects-9' },
		} );

		expect( mockPreviewProperties ).toHaveBeenCalledWith( {
			collectionId: 9,
			rowId: 77,
		} );
	} );

	it( "asks for the next result's rows once the highlight settles", async () => {
		const next = {
			id: 77,
			title: 'Ship the thing',
			path: 'ship-the-thing-77',
			collection: { id: 9, title: 'Projects', path: 'projects-9' },
		};

		await renderPreview( PAGE_DOC, [ PAGE_DOC, next ] );
		act( () => {
			jest.advanceTimersByTime( 299 );
		} );
		expect( mockPreloadPreviewRows ).not.toHaveBeenCalled();

		act( () => {
			jest.advanceTimersByTime( 1 );
		} );
		expect( mockPreloadPreviewRows ).toHaveBeenCalledWith( {
			properties: [ 9, 77 ],
		} );
	} );

	it( "asks for the highlighted result's tables without waiting for its content", async () => {
		await renderPreview( {
			...PAGE_DOC,
			tables: [ { collectionId: 42 } ],
		} );
		expect( mockPreloadPreviewRows ).not.toHaveBeenCalled();

		act( () => {
			jest.advanceTimersByTime( 80 );
		} );
		expect( mockPreloadPreviewRows ).toHaveBeenCalledWith( {
			table: 42,
			view: null,
		} );
	} );

	it( 'asks for nothing ahead while the highlight keeps moving', async () => {
		const row = ( id ) => ( {
			id,
			title: `Row ${ id }`,
			path: `row-${ id }`,
			collection: { id: 9, title: 'Projects', path: 'projects-9' },
		} );
		const documents = [ row( 1 ), row( 2 ), row( 3 ), row( 4 ) ];

		const { rerender } = await renderPreview( documents[ 0 ], documents );
		for ( const doc of documents.slice( 1, 3 ) ) {
			act( () => {
				jest.advanceTimersByTime( 50 );
			} );
			await act( async () => {
				rerender(
					<CommandPalettePreview
						doc={ doc }
						documents={ documents }
					/>
				);
			} );
		}
		act( () => {
			jest.advanceTimersByTime( 300 );
		} );

		// Only the highlighted row's properties, and the next one's from
		// where the highlight stopped.
		const asked = mockPreloadPreviewRows.mock.calls.map(
			( [ args ] ) => args.properties[ 1 ]
		);
		expect( asked ).toEqual( [ 3, 4 ] );
	} );

	it( 'asks for nothing ahead from the last result', async () => {
		await renderPreview( PAGE_DOC, [ PAGE_DOC ] );
		act( () => {
			jest.advanceTimersByTime( 1000 );
		} );

		expect( mockPreloadPreviewRows ).not.toHaveBeenCalled();
	} );

	it( "doesn't list properties for a page", async () => {
		await renderPreview();

		expect( mockPreviewProperties ).not.toHaveBeenCalled();
	} );

	it( 'shows only the header when the document has no previewable blocks', async () => {
		mockDocumentRecord.mockReturnValue( recordFor( 42 ) );
		mockParse.mockReturnValue( [ block( 'cortext/document-properties' ) ] );

		const { container } = await renderPreview();

		expect(
			container.querySelector( '[data-testid="block-preview"]' )
		).toBeNull();
		expect( screen.getByText( 'Roadmap' ) ).toBeInTheDocument();
	} );

	it( "uses the document's featured image as the cover", async () => {
		mockDocumentRecord.mockReturnValue(
			recordFor( 42, { featured_media: 7 } )
		);
		mockUseEntityRecord.mockImplementation( ( kind, name, id ) => ( {
			record: {
				id,
				media_details: {
					sizes: { large: { source_url: 'https://x/l.jpg' } },
				},
			},
			hasResolved: true,
		} ) );

		const { container } = await renderPreview();

		expect( mockUseEntityRecord ).toHaveBeenCalledWith(
			'root',
			'media',
			7
		);
		expect(
			container.querySelector( '.cortext-command-palette__preview-cover' )
		).toHaveAttribute( 'src', 'https://x/l.jpg' );
	} );

	it( 'falls back to the search excerpt when the record cannot be loaded', async () => {
		// A failed fetch can still leave the shell list's partial record.
		mockDocumentRecord.mockReturnValue( {
			record: { id: 42, content: { raw: undefined } },
			hasResolved: true,
		} );

		await renderPreview( { ...PAGE_DOC, excerpt: 'Quarterly themes.' } );

		expect( screen.getByText( 'Quarterly themes.' ) ).toBeInTheDocument();
	} );

	it( 'asks core-data for only the preview fields of the highlighted document', async () => {
		mockDocumentRecord.mockReturnValue( recordFor( 42 ) );

		const { rerender } = await renderPreview();

		const query = { _fields: 'id,content.raw,featured_media,modified' };
		expect( mockDocumentRecord ).toHaveBeenCalledWith(
			'postType',
			'crtxt_document',
			42,
			query
		);

		// Request the next document immediately so a cached record can resolve
		// in the same render.
		rerender( <CommandPalettePreview doc={ { id: 77, title: 'Bob' } } /> );

		expect( mockDocumentRecord ).toHaveBeenLastCalledWith(
			'postType',
			'crtxt_document',
			77,
			query
		);
	} );

	it( 'prefetches the listed documents it does not have in one idle request', async () => {
		mockHasEntityRecord.mockImplementation(
			( kind, name, id ) => id === 77
		);

		await renderPreview( PAGE_DOC, [
			PAGE_DOC,
			{ id: 77, title: 'Bob' },
			{ id: 91, title: 'Carol' },
		] );

		expect( mockGetEntityRecords ).not.toHaveBeenCalled();

		await act( async () => {
			jest.runOnlyPendingTimers();
		} );

		expect( mockGetEntityRecords ).toHaveBeenCalledTimes( 1 );
		expect( mockGetEntityRecords ).toHaveBeenCalledWith(
			'postType',
			'crtxt_document',
			{
				_fields: 'id,content.raw,featured_media,modified',
				include: [ 42, 91 ],
				per_page: 2,
				status: [ 'draft', 'private', 'publish' ],
			}
		);
	} );

	it( 'skips the prefetch when every listed document is already loaded', async () => {
		mockHasEntityRecord.mockReturnValue( true );

		await renderPreview( PAGE_DOC, [ PAGE_DOC ] );
		await act( async () => {
			jest.runOnlyPendingTimers();
		} );

		expect( mockGetEntityRecords ).not.toHaveBeenCalled();
	} );
} );
