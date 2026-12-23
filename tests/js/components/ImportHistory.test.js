import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockNavigate = jest.fn();

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

jest.mock( '@tanstack/react-router', () => ( {
	useNavigate: () => mockNavigate,
} ) );

jest.mock( '@wordpress/date', () => ( {
	humanTimeDiff: () => '2 minutes ago',
} ) );

jest.mock( '../../../src/documents', () => ( {
	documentTitle: ( record ) => record.title || '(untitled)',
	listIconForRecord: () => null,
} ) );

jest.mock( '@wordpress/components', () => ( {
	Button: ( { children, onClick, 'aria-expanded': expanded } ) => (
		<button onClick={ onClick } aria-expanded={ expanded }>
			{ children }
		</button>
	),
	ProgressBar: ( { value } ) => (
		<div role="progressbar" aria-valuenow={ value } />
	),
	__experimentalHStack: ( { children } ) => <div>{ children }</div>,
	Card: ( { children } ) => <div>{ children }</div>,
	CardBody: ( { children } ) => <div>{ children }</div>,
	Notice: ( { children, status } ) => (
		<div role="status" data-status={ status }>
			{ children }
		</div>
	),
	__experimentalHeading: ( { children, level = 2 } ) => {
		const Tag = `h${ level }`;
		return <Tag>{ children }</Tag>;
	},
	__experimentalText: ( { children } ) => <p>{ children }</p>,
} ) );

import apiFetch from '@wordpress/api-fetch';
import ImportHistory from '../../../src/components/ImportHistory';

const collection = {
	id: 10,
	title: 'Projects',
	path: 'projects-10',
	is_collection: true,
};

const importWith = ( overrides ) => ( {
	id: 'job-1',
	source: 'notion',
	kind: 'database',
	document: collection,
	status: 'done',
	message: null,
	processed: 5,
	finished_at: '2026-12-02T10:00:00+00:00',
	skipped: [],
	...overrides,
} );

describe( 'ImportHistory', () => {
	beforeEach( () => {
		apiFetch.mockReset();
		mockNavigate.mockReset();
	} );

	it( 'renders nothing without imports', async () => {
		apiFetch.mockResolvedValue( { imports: [] } );

		const { container } = render( <ImportHistory refreshKey={ 0 } /> );

		await waitFor( () => expect( apiFetch ).toHaveBeenCalled() );
		expect( container ).toBeEmptyDOMElement();
	} );

	it( 'lists what an import skipped by reason, with links to the documents', async () => {
		apiFetch.mockResolvedValue( {
			imports: [
				importWith( {
					skipped: [
						{
							reason: 'unsupported_property',
							count: 1,
							kinds: { relation: 1 },
							documents: [
								{
									...collection,
									kinds: { relation: 1 },
									labels: [ 'Tasks' ],
								},
							],
						},
						{
							reason: 'unsupported_block',
							count: 5,
							kinds: { child_page: 5 },
							documents: [
								{
									id: 11,
									title: 'Launch',
									path: 'launch-11',
									collection: { id: 10 },
									kinds: { child_page: 2 },
									labels: [],
								},
							],
						},
					],
				} ),
			],
		} );

		render( <ImportHistory refreshKey={ 0 } /> );

		expect( await screen.findByText( 'Imports' ) ).toBeVisible();
		expect( screen.getByText( '5 documents imported.' ) ).toBeVisible();
		expect( screen.queryByText( '2 child pages' ) ).not.toBeInTheDocument();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Good to know' } )
		);
		expect(
			screen.getByText( '1 property Cortext doesn’t have yet' )
		).toBeVisible();
		expect( screen.getByText( '“Tasks”' ) ).toBeVisible();
		expect(
			screen.getByText( '5 blocks Cortext doesn’t have yet' )
		).toBeVisible();
		expect( screen.getByText( '2 child pages' ) ).toBeVisible();
		expect(
			screen.getByText( 'And 3 more not listed here.' )
		).toBeVisible();

		fireEvent.click( screen.getByRole( 'button', { name: 'Launch' } ) );
		expect( mockNavigate ).toHaveBeenCalledWith( {
			to: '/$',
			params: { _splat: 'launch-11' },
		} );
	} );

	it( 'says why each thing wasn’t imported, and what to do', async () => {
		apiFetch.mockResolvedValue( {
			imports: [
				importWith( {
					skipped: [
						{
							reason: 'property_not_imported',
							count: 1,
							kinds: { rollup: 1 },
							documents: [
								{
									...collection,
									kinds: { rollup: 1 },
									labels: [ 'Project count' ],
									causes: [
										{
											cause: 'rollup_relation_skipped',
											label: 'Project count',
											detail: 'Project',
										},
									],
								},
							],
						},
						{
							reason: 'unreadable',
							count: 1,
							kinds: { page: 1 },
							documents: [
								{
									id: 11,
									title: 'Launch',
									path: 'launch-11',
									kinds: { page: 1 },
									labels: [],
									causes: [ { cause: 'not_shared' } ],
								},
							],
						},
					],
				} ),
			],
		} );

		render( <ImportHistory refreshKey={ 0 } /> );

		expect(
			await screen.findByText(
				'Cortext can’t see it in Notion: it isn’t shared with your integration, or it was deleted.'
			)
		).toBeVisible();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Good to know' } )
		);
		expect(
			screen.getByText( '1 property that couldn’t be imported' )
		).toBeVisible();
		expect(
			screen.getByText(
				'“Project count” wasn’t imported: it rolls up “Project”, which wasn’t imported.'
			)
		).toBeVisible();
		expect(
			screen.getByText(
				'Cortext can’t see it in Notion: it isn’t shared with your integration, or it was deleted.'
			)
		).toBeVisible();
		expect(
			screen.getByText(
				'Share it with the integration in Notion, then import again.'
			)
		).toBeVisible();
	} );

	it( 'says where the rest are when no document can be listed', async () => {
		apiFetch.mockResolvedValue( {
			imports: [
				importWith( {
					skipped: [
						{
							reason: 'unreadable',
							count: 1,
							kinds: { page: 1 },
							documents: [],
						},
					],
				} ),
			],
		} );

		render( <ImportHistory refreshKey={ 0 } /> );

		expect(
			await screen.findByText(
				'In documents you can’t open from here, like ones in Trash.'
			)
		).toBeVisible();
	} );

	it( 'shows what needs a look up front, and the rest folded away', async () => {
		const relation = ( id, title, cause ) => ( {
			id,
			title,
			path: `${ title }-${ id }`,
			is_collection: true,
			kinds: { relation: 1 },
			labels: [],
			causes: [ { cause, label: 'Owner', detail: 'People' } ],
		} );
		apiFetch.mockResolvedValue( {
			imports: [
				importWith( {
					skipped: [
						{
							reason: 'property_not_imported',
							count: 3,
							kinds: { relation: 3 },
							documents: [
								relation(
									21,
									'Tasks',
									'relation_target_not_imported'
								),
								relation(
									22,
									'Notes',
									'rollup_relation_skipped'
								),
							],
						},
					],
				} ),
			],
		} );

		render( <ImportHistory refreshKey={ 0 } /> );

		expect(
			await screen.findByText( 'Some things need a look.' )
		).toBeVisible();
		expect(
			screen.getByText( '1 property that couldn’t be imported' )
		).toBeVisible();
		expect(
			screen.getByText( 'Import People too, then import this again.' )
		).toBeVisible();
		expect(
			screen.queryByRole( 'button', { name: 'Notes' } )
		).not.toBeInTheDocument();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Good to know' } )
		);
		expect(
			screen.getByText( '2 properties that couldn’t be imported' )
		).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'Notes' } ) ).toBeVisible();
		expect(
			screen.getByText( 'And 1 more not listed here.' )
		).toBeVisible();
	} );

	it( 'keeps what isn’t listed with what needs a look', async () => {
		apiFetch.mockResolvedValue( {
			imports: [
				importWith( {
					skipped: [
						{
							reason: 'unsupported_block',
							count: 1,
							kinds: { child_page: 1 },
							documents: [],
						},
						{
							reason: 'link_not_imported',
							count: 3,
							kinds: { link: 3 },
							documents: [
								{
									id: 11,
									title: 'Launch',
									path: 'launch-11',
									kinds: { link: 1 },
									labels: [],
									causes: [ { cause: 'not_shared' } ],
								},
							],
						},
					],
				} ),
			],
		} );

		render( <ImportHistory refreshKey={ 0 } /> );

		expect(
			await screen.findByText( '3 links to pages that weren’t imported' )
		).toBeVisible();
		expect(
			screen.getByText( 'And 2 more not listed here.' )
		).toBeVisible();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Good to know' } )
		);
		expect(
			screen.getByText( '1 block Cortext doesn’t have yet' )
		).toBeVisible();
	} );

	it( 'says when everything was imported, and why an import stopped', async () => {
		apiFetch.mockResolvedValue( {
			imports: [
				importWith( { id: 'job-2' } ),
				importWith( {
					id: 'job-1',
					document: null,
					status: 'error',
					processed: 2,
					message:
						'The collection was moved to Trash, so the import stopped.',
				} ),
			],
		} );

		render( <ImportHistory refreshKey={ 0 } /> );

		expect(
			await screen.findByText(
				'5 documents imported. Everything was imported.'
			)
		).toBeVisible();
		expect(
			screen.getByText(
				'2 documents imported. The collection was moved to Trash, so the import stopped.'
			)
		).toBeVisible();
		expect(
			screen.getByText( 'A collection that’s gone now' )
		).toBeVisible();
	} );

	it( 'says what an export file didn’t include', async () => {
		const missing = ( reason, labels ) => ( {
			reason,
			count: 1,
			kinds: { it: 1 },
			documents: [
				{ ...collection, kinds: { it: 1 }, labels, causes: [] },
			],
		} );
		apiFetch.mockResolvedValue( {
			imports: [
				importWith( {
					source: 'notion-export',
					skipped: [
						missing( 'views_not_in_export', [] ),
						missing( 'status_groups_not_in_export', [ 'Stage' ] ),
						missing( 'rows_not_in_export', [ 'New project' ] ),
					],
				} ),
			],
		} );
		render( <ImportHistory /> );

		expect(
			await screen.findByText(
				'5 documents imported. Not imported: views and filters, status groups, row templates or hidden rows.'
			)
		).toBeVisible();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Good to know' } )
		);
		expect( screen.getByText( '“Stage”' ) ).toBeVisible();
		expect( screen.getByText( '“New project”' ) ).toBeVisible();
		expect( screen.getAllByText( 'Projects' ) ).toHaveLength( 3 );
	} );

	it( 'keeps the details closed when only views are missing', async () => {
		apiFetch.mockResolvedValue( {
			imports: [
				importWith( {
					skipped: [
						{
							reason: 'views_not_in_export',
							count: 1,
							kinds: { view: 1 },
							documents: [],
						},
					],
				} ),
			],
		} );
		render( <ImportHistory /> );

		expect(
			await screen.findByText(
				'5 documents imported. Not imported: views and filters.'
			)
		).toBeVisible();
		expect( screen.queryByText( 'Good to know' ) ).toBeNull();
	} );

	it( 'loads again when the refresh key changes', async () => {
		apiFetch.mockResolvedValue( { imports: [] } );
		const { rerender } = render( <ImportHistory refreshKey={ 0 } /> );
		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );

		apiFetch.mockResolvedValue( { imports: [ importWith() ] } );
		rerender( <ImportHistory refreshKey={ 1 } /> );

		expect( await screen.findByText( 'Imports' ) ).toBeVisible();
		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'shows an import running here with its progress', async () => {
		apiFetch.mockResolvedValue( { imports: [] } );

		render(
			<ImportHistory
				refreshKey={ 0 }
				jobs={ [
					{
						key: 'a',
						title: 'Handbook',
						status: 'running',
						phase: 'content',
						contentDone: 3,
						contentTotal: 12,
					},
				] }
			/>
		);

		expect( await screen.findByText( 'Handbook' ) ).toBeVisible();
		expect(
			screen.getByText( 'Bringing in content: 3 of 12 documents…' )
		).toBeVisible();
		expect( screen.getByRole( 'progressbar' ) ).toBeVisible();
		expect(
			screen.getByText( 'Keep this tab open until they finish.' )
		).toBeVisible();
	} );

	it( "shows how many of an export's documents are in", async () => {
		apiFetch.mockResolvedValue( { imports: [] } );

		render(
			<ImportHistory
				refreshKey={ 0 }
				jobs={ [
					{
						key: 'a',
						title: 'Handbook',
						status: 'running',
						phase: 'rows',
						processed: 4,
						total: 12,
					},
				] }
			/>
		);

		expect(
			await screen.findByText( 'Importing 4 of 12 documents…' )
		).toBeVisible();
		expect( screen.getByRole( 'progressbar' ) ).toHaveAttribute(
			'aria-valuenow',
			'33'
		);
	} );

	it( "leaves an export's total out once its documents are in", async () => {
		apiFetch.mockResolvedValue( { imports: [] } );

		render(
			<ImportHistory
				refreshKey={ 0 }
				jobs={ [
					{
						key: 'a',
						title: 'Handbook',
						status: 'running',
						phase: 'views',
						processed: 12,
						total: 12,
					},
				] }
			/>
		);

		expect( await screen.findByText( 'Importing…' ) ).toBeVisible();
		expect( screen.getByRole( 'progressbar' ) ).not.toHaveAttribute(
			'aria-valuenow'
		);
	} );

	it( "keeps the content's progress while a row's own pages are imported", async () => {
		apiFetch.mockResolvedValue( { imports: [] } );

		render(
			<ImportHistory
				refreshKey={ 0 }
				jobs={ [
					{
						key: 'a',
						title: 'Handbook',
						status: 'running',
						phase: 'pages',
						contentStarted: true,
						processed: 35,
						total: 35,
						contentDone: 6,
						contentTotal: 24,
					},
				] }
			/>
		);

		expect(
			await screen.findByText( 'Bringing in content: 6 of 24 documents…' )
		).toBeVisible();
		expect( screen.getByRole( 'progressbar' ) ).toHaveAttribute(
			'aria-valuenow',
			'25'
		);
	} );

	it( 'counts what is in so far when the total is not known', async () => {
		apiFetch.mockResolvedValue( { imports: [] } );

		render(
			<ImportHistory
				refreshKey={ 0 }
				jobs={ [
					{
						key: 'a',
						title: 'Handbook',
						status: 'running',
						phase: 'pages',
						processed: 4,
					},
				] }
			/>
		);

		expect(
			await screen.findByText( 'Imported 4 documents so far…' )
		).toBeVisible();
		expect( screen.getByRole( 'progressbar' ) ).not.toHaveAttribute(
			'aria-valuenow'
		);
	} );

	it( 'shows an import finished here once, open, with its notes', async () => {
		apiFetch.mockResolvedValue( {
			imports: [
				importWith( {
					id: 'job-1',
					skipped: [
						{
							reason: 'unsupported_block',
							count: 2,
							kinds: { child_page: 2 },
							documents: [],
						},
					],
				} ),
			],
		} );

		render(
			<ImportHistory
				refreshKey={ 0 }
				jobs={ [
					{
						key: 'a',
						job_id: 'job-1',
						title: 'Tasks',
						status: 'done',
						noteLines: [ 'Score wasn’t imported.' ],
					},
				] }
			/>
		);

		expect(
			await screen.findByText( 'Score wasn’t imported.' )
		).toBeVisible();
		expect( screen.getAllByText( '5 documents imported.' ) ).toHaveLength(
			1
		);
		expect(
			screen.getByText( '2 blocks Cortext doesn’t have yet' )
		).toBeVisible();
	} );

	it( 'gives the character to one import at a time', async () => {
		apiFetch.mockResolvedValue( {
			imports: [ importWith( { id: 'old' } ) ],
		} );
		const job = ( key, status ) => ( { key, title: key, status } );
		const shown = () =>
			[ ...document.querySelectorAll( '.cortext-character' ) ].map(
				( character ) => [
					character
						.closest( 'li' )
						.querySelector( '.cortext-import-history__body p' )
						.textContent,
					character.dataset.state,
				]
			);
		const show = ( ...jobs ) => (
			<ImportHistory refreshKey={ 0 } jobs={ jobs } />
		);

		// An import from an earlier visit doesn't have it.
		const { rerender } = render( show() );
		expect(
			await screen.findByText( /Everything was imported/ )
		).toBeVisible();
		expect( shown() ).toEqual( [] );

		rerender( show( job( 'B', 'queued' ), job( 'A', 'running' ) ) );
		expect( shown() ).toEqual( [ [ 'A', 'importing' ] ] );

		rerender( show( job( 'B', 'running' ), job( 'A', 'error' ) ) );
		expect( shown() ).toEqual( [ [ 'B', 'importing' ] ] );

		rerender( show( job( 'B', 'done' ), job( 'A', 'error' ) ) );
		expect( shown() ).toEqual( [ [ 'B', 'done' ] ] );

		rerender( show( job( 'A', 'error' ) ) );
		expect( shown() ).toEqual( [ [ 'A', 'failed' ] ] );
	} );

	it( 'shows an import waiting its turn without progress', async () => {
		apiFetch.mockResolvedValue( { imports: [] } );

		render(
			<ImportHistory
				refreshKey={ 0 }
				jobs={ [ { key: 'a', title: 'Roadmap', status: 'queued' } ] }
			/>
		);

		expect(
			await screen.findByText( 'Waiting for the imports before it…' )
		).toBeVisible();
		expect( screen.queryByRole( 'progressbar' ) ).not.toBeInTheDocument();
		expect(
			screen.getByText( 'Keep this tab open until they finish.' )
		).toBeVisible();
	} );

	it( 'doesn’t say everything was imported when the import left notes', async () => {
		apiFetch.mockResolvedValue( {
			imports: [ importWith( { id: 'job-1' } ) ],
		} );

		render(
			<ImportHistory
				refreshKey={ 0 }
				jobs={ [
					{
						key: 'a',
						job_id: 'job-1',
						title: 'Tasks',
						status: 'done',
						noteLines: [ '“Board” wasn’t imported.' ],
					},
				] }
			/>
		);

		expect(
			await screen.findByText( '“Board” wasn’t imported.' )
		).toBeVisible();
		expect( screen.getByText( '5 documents imported.' ) ).toBeVisible();
	} );

	it( 'says why an import started here failed before the list has it', async () => {
		apiFetch.mockResolvedValue( { imports: [] } );

		render(
			<ImportHistory
				refreshKey={ 0 }
				jobs={ [
					{
						key: 'a',
						title: 'Tasks',
						status: 'error',
						message: 'Notion said no.',
					},
				] }
			/>
		);

		expect(
			await screen.findByText( 'Couldn’t finish the import.' )
		).toBeVisible();
		expect( screen.getByText( 'Notion said no.' ) ).toBeVisible();
		expect( screen.queryByRole( 'progressbar' ) ).not.toBeInTheDocument();
	} );

	it( 'keeps older imports short until asked for the rest', async () => {
		apiFetch.mockResolvedValue( {
			imports: [ 1, 2, 3, 4, 5 ].map( ( n ) =>
				importWith( { id: `job-${ n }`, processed: n } )
			),
		} );

		render( <ImportHistory refreshKey={ 0 } /> );
		const button = await screen.findByRole( 'button', {
			name: 'Show 2 more',
		} );
		expect(
			screen.queryByText(
				'5 documents imported. Everything was imported.'
			)
		).not.toBeInTheDocument();

		fireEvent.click( button );
		expect(
			screen.getByText( '5 documents imported. Everything was imported.' )
		).toBeVisible();
	} );

	it( 'says so when the list can’t load', async () => {
		apiFetch.mockRejectedValue( new Error( 'nope' ) );

		render( <ImportHistory refreshKey={ 0 } /> );

		expect(
			await screen.findByText( 'Couldn’t load recent imports.' )
		).toBeVisible();
	} );
} );
