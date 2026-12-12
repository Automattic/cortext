/**
 * Tests for `src/components/NotionPicker.js` as rendered: what picking a
 * page includes, and what the import bar offers.
 */

import { act, fireEvent, render, screen, within } from '@testing-library/react';

jest.mock( '@tanstack/react-router', () => ( {
	useNavigate: () => jest.fn(),
} ) );

jest.mock( '../../../src/documents', () => ( {
	listIconForRecord: () => null,
} ) );

import NotionPicker from '../../../src/components/NotionPicker';

const pages = [
	{ id: 'handbook', title: 'Handbook', parent_id: '' },
	{ id: 'onboarding', title: 'Onboarding', parent_id: 'handbook' },
];

function renderPicker( props = {} ) {
	const onImportPages = jest.fn();
	render(
		<NotionPicker
			pages={ pages }
			collections={ [] }
			importJobs={ {} }
			onImportPages={ onImportPages }
			onImportCollections={ jest.fn() }
			{ ...props }
		/>
	);
	return { onImportPages };
}

describe( 'NotionPicker', () => {
	it( 'includes what a picked page holds and imports the page alone', () => {
		const { onImportPages } = renderPicker();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Show what’s inside' } )
		);
		fireEvent.click( screen.getByRole( 'checkbox', { name: 'Handbook' } ) );

		expect(
			screen.getByRole( 'checkbox', { name: 'Onboarding' } )
		).toBeDisabled();
		expect( screen.getByText( 'Included' ) ).toBeVisible();

		fireEvent.click( screen.getByRole( 'button', { name: 'Import 1' } ) );
		expect( onImportPages ).toHaveBeenCalledWith( {
			id: 'handbook',
			title: 'Handbook',
			source: { page_id: 'handbook' },
		} );
	} );

	it( 'offers to update a page imported since the list loaded', () => {
		renderPicker( {
			importJobs: { handbook: { status: 'done', document_id: 5 } },
		} );

		fireEvent.click( screen.getByRole( 'checkbox', { name: 'Handbook' } ) );

		expect( screen.getByText( 'Imported' ) ).toBeVisible();
		expect(
			screen.getByRole( 'button', { name: 'Update 1' } )
		).toBeVisible();
	} );

	it( 'marks an item whose import failed, and lets it be picked again', () => {
		renderPicker( { importJobs: { handbook: { status: 'error' } } } );

		expect( screen.getByText( 'Couldn’t import' ) ).toBeVisible();
		expect(
			screen.getByRole( 'checkbox', { name: 'Handbook' } )
		).toBeEnabled();
	} );

	it( 'says an update failed without calling the item imported', () => {
		renderPicker( {
			pages: [ { ...pages[ 0 ], document_id: 5 } ],
			importJobs: { handbook: { status: 'error' } },
		} );

		expect( screen.getByText( 'Couldn’t update' ) ).toBeVisible();
		expect( screen.queryByText( 'Imported' ) ).not.toBeInTheDocument();
	} );

	it( 'warns without an Add button when the target comes in with a page imported later', () => {
		renderPicker( {
			pages: [
				...pages,
				{ id: 'archive', title: 'Archive', parent_id: '' },
			],
			collections: [
				{
					id: 'tasks',
					title: 'Tasks',
					parent_id: 'handbook',
					relation_targets: [],
				},
				{
					id: 'notes',
					title: 'Notes',
					parent_id: 'archive',
					relation_targets: [ 'tasks' ],
				},
			],
		} );

		fireEvent.click( screen.getByRole( 'checkbox', { name: 'Archive' } ) );
		fireEvent.click( screen.getByRole( 'checkbox', { name: 'Handbook' } ) );

		expect(
			screen.getByText(
				'“Notes” is imported with “Archive” and links to “Tasks”, which is imported after it, so those links will be left out. Import “Tasks” first to keep them.'
			)
		).toBeVisible();
		expect(
			screen.queryByRole( 'button', { name: /^Add/ } )
		).not.toBeInTheDocument();
	} );

	it.each( [
		[ 'itself', { projects: { status: 'running' } } ],
		[ 'with the page that holds it', { handbook: { status: 'done' } } ],
	] )(
		'says nothing about a target imported in this session %s',
		( _, importJobs ) => {
			renderPicker( {
				collections: [
					{
						id: 'tasks',
						title: 'Tasks',
						parent_id: '',
						relation_targets: [ 'projects' ],
					},
					{
						id: 'projects',
						title: 'Projects',
						parent_id: 'handbook',
						relation_targets: [],
					},
				],
				importJobs,
			} );

			fireEvent.click(
				screen.getByRole( 'checkbox', { name: 'Tasks' } )
			);

			expect( screen.queryByText( /links to/ ) ).not.toBeInTheDocument();
		}
	);

	it( 'still warns when the target’s import failed', () => {
		renderPicker( {
			collections: [
				{
					id: 'tasks',
					title: 'Tasks',
					parent_id: '',
					relation_targets: [ 'projects' ],
				},
				{
					id: 'projects',
					title: 'Projects',
					parent_id: '',
					relation_targets: [],
				},
			],
			importJobs: { projects: { status: 'error' } },
		} );

		fireEvent.click( screen.getByRole( 'checkbox', { name: 'Tasks' } ) );

		expect(
			screen.getByText(
				'“Tasks” links to “Projects”. Add “Projects” too to keep those links.'
			)
		).toBeVisible();
		expect(
			screen.getByRole( 'button', { name: /^Add/ } )
		).toBeInTheDocument();
	} );

	it( 'says so when a search matches nothing', () => {
		renderPicker();

		fireEvent.change( screen.getByRole( 'searchbox' ), {
			target: { value: 'nope' },
		} );

		expect( screen.getByText( 'No pages match.' ) ).toBeVisible();
	} );

	describe( 'checking first', () => {
		const collections = [
			{
				id: 'ds-tasks',
				title: 'Tasks',
				parent_id: 'handbook',
				relation_targets: [],
			},
			{
				id: 'ds-projects',
				title: 'Projects',
				parent_id: '',
				relation_targets: [ 'ds-tasks' ],
			},
		];
		const preview = {
			collections: [
				{
					data_source_id: 'ds-projects',
					title: 'Projects',
					updating: false,
					blocked: null,
				},
			],
			skipped: [
				{
					reason: 'values_only',
					count: 1,
					kinds: { formula: 1 },
					documents: [
						{
							id: 'ds-projects',
							title: 'Projects',
							is_collection: true,
							kinds: { formula: 1 },
							labels: [ 'Overdue' ],
							causes: [
								{
									cause: 'formula_static',
									label: 'Overdue',
									detail: 'Unknown function: link',
								},
							],
						},
					],
				},
			],
		};

		it( 'previews the collections picked on their own, then imports the pick', async () => {
			const onPreview = jest.fn().mockResolvedValue( preview );
			const onImportCollections = jest.fn();
			const { onImportPages } = renderPicker( {
				collections,
				onPreview,
				onImportCollections,
			} );

			fireEvent.click(
				screen.getByRole( 'checkbox', { name: 'Handbook' } )
			);
			fireEvent.click(
				screen.getByRole( 'checkbox', { name: 'Projects' } )
			);
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Check first' } )
			);

			// Tasks comes in with Handbook, in a job that runs first, so
			// Projects can count on it.
			expect( onPreview ).toHaveBeenCalledWith(
				{
					dataSourceIds: [ 'ds-projects' ],
					arrivingIds: [ 'ds-tasks' ],
				},
				expect.objectContaining( { signal: expect.any( AbortSignal ) } )
			);
			expect(
				await screen.findByText(
					'1 property that will be imported as plain values'
				)
			).toBeVisible();
			expect(
				screen.getByText(
					'“Overdue” will be imported as the values Notion calculated. Cortext can’t run its formula: Unknown function: link'
				)
			).toBeVisible();

			fireEvent.click(
				screen.getByRole( 'button', { name: 'Import 2' } )
			);
			expect( onImportPages ).toHaveBeenCalledTimes( 1 );
			expect( onImportCollections ).toHaveBeenCalledWith(
				[ 'ds-projects' ],
				'Projects'
			);
			expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
		} );

		it( 'won’t import a collection that can’t be updated', async () => {
			renderPicker( {
				collections,
				onPreview: jest.fn().mockResolvedValue( {
					collections: [
						{
							...preview.collections[ 0 ],
							updating: true,
							blocked:
								'“Projects” was imported before and is archived. Unarchive it to import it again.',
						},
					],
					skipped: [],
				} ),
			} );

			fireEvent.click(
				screen.getByRole( 'checkbox', { name: 'Projects' } )
			);
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Check first' } )
			);

			// The notice also speaks its message, so it shows up twice.
			expect(
				(
					await screen.findAllByText(
						'“Projects” was imported before and is archived. Unarchive it to import it again.'
					)
				)[ 0 ]
			).toBeVisible();
			const dialog = screen.getByRole( 'dialog' );
			expect(
				within( dialog ).getByRole( 'button', { name: 'Import 1' } )
			).toHaveAttribute( 'aria-disabled', 'true' );
		} );

		it( 'says when Notion asks to wait, and stops asking once closed', async () => {
			let retry;
			renderPicker( {
				collections,
				onPreview: ( pick, options ) => {
					retry = options;
					return new Promise( () => {} );
				},
			} );

			fireEvent.click(
				screen.getByRole( 'checkbox', { name: 'Projects' } )
			);
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Check first' } )
			);
			act( () => retry.onWait( 3 ) );

			expect(
				screen.getByText(
					'Notion asked us to slow down. Trying again in 3 seconds…'
				)
			).toBeVisible();

			fireEvent.click( screen.getByRole( 'button', { name: 'Cancel' } ) );
			expect( retry.signal.aborted ).toBe( true );
		} );

		it( 'isn’t offered for pages alone, even with collections inside', () => {
			renderPicker( { collections, onPreview: jest.fn() } );

			fireEvent.click(
				screen.getByRole( 'checkbox', { name: 'Handbook' } )
			);

			expect(
				screen.queryByRole( 'button', { name: 'Check first' } )
			).not.toBeInTheDocument();
		} );
	} );
} );
