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
	Button: ( { children, onClick } ) => (
		<button onClick={ onClick }>{ children }</button>
	),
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

		expect( await screen.findByText( 'Recent imports' ) ).toBeVisible();
		expect( screen.getByText( '5 documents imported.' ) ).toBeVisible();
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

	it( 'says when everything came across, and why an import stopped', async () => {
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
				'5 documents imported. Everything came across.'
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

	it( 'loads again when the refresh key changes', async () => {
		apiFetch.mockResolvedValue( { imports: [] } );
		const { rerender } = render( <ImportHistory refreshKey={ 0 } /> );
		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );

		apiFetch.mockResolvedValue( { imports: [ importWith() ] } );
		rerender( <ImportHistory refreshKey={ 1 } /> );

		expect( await screen.findByText( 'Recent imports' ) ).toBeVisible();
		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'says so when the list can’t load', async () => {
		apiFetch.mockRejectedValue( new Error( 'nope' ) );

		render( <ImportHistory refreshKey={ 0 } /> );

		expect(
			await screen.findByText( 'Couldn’t load recent imports.' )
		).toBeVisible();
	} );
} );
