/**
 * Tests for `src/components/NotionPicker.js` as rendered: what picking a
 * page includes, and what the import bar offers.
 */

import { fireEvent, render, screen } from '@testing-library/react';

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
				'“Notes” comes in with “Archive” and links to “Tasks”, which is imported after it, so those links won’t come across. Import “Tasks” first to keep them.'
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
				'“Tasks” links to “Projects”. Add “Projects” too so those links come across.'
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

		expect(
			screen.getByText( 'Nothing matches that search.' )
		).toBeVisible();
	} );
} );
