/**
 * Tests for `src/components/RevisionChanges.js`.
 *
 * The list under the open version in History: what it changed against the
 * version before it.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';

let mockRevisions = {};
let mockFields = [];

jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	Button: ( { children, onClick } ) => (
		<button type="button" onClick={ onClick }>
			{ children }
		</button>
	),
} ) );

jest.mock( '@wordpress/core-data', () => ( {
	__esModule: true,
	useEntityRecord: () => ( { record: null } ),
} ) );

jest.mock( '@wordpress/i18n', () => ( {
	__esModule: true,
	__: ( text ) => text,
	_n: ( single, plural, count ) => ( count === 1 ? single : plural ),
	sprintf: ( text, value ) => text.replace( /%d/, value ),
} ) );

jest.mock( '../../../src/components/DocumentIcon', () => ( { icon } ) => (
	<span data-testid="icon">{ icon }</span>
) );

jest.mock( '../../../src/components/EditableCell', () => ( {
	formatDisplay: ( value ) =>
		value === null || value === undefined ? '' : String( value ),
} ) );

jest.mock( '../../../src/components/DocumentPropertiesContext', () => ( {
	useDocumentPropertiesContext: () => ( { fields: mockFields } ),
} ) );

jest.mock( '../../../src/components/rowDetailUtils', () => ( {
	rowDetailDisplayFieldType: ( field ) => field.cortextFieldType,
	usesHydratedValue: ( field ) => field.cortextFieldType === 'relation',
} ) );

jest.mock( '../../../src/utils/place', () => ( {
	placeCoordsKey: ( id ) => `${ id }-coords`,
} ) );

// The real carriesRevisionMeta, without the editor stores its module reads.
jest.mock( '@wordpress/editor', () => ( { store: {} } ) );
jest.mock( '../../../src/lock-unlock', () => ( {
	unlock: ( value ) => value,
} ) );

jest.mock( '../../../src/hooks/useRevisions', () => ( {
	revisionMetaValue: ( revision, key, fallback ) =>
		revision?.meta?.[ key ] ?? fallback,
	revisionFeaturedMedia: ( revision ) => revision?.featured_media ?? 0,
	revisionIconChanged: ( current, previous ) =>
		Boolean( current && previous ) &&
		( current.meta?.cortext_document_icon ?? '' ) !==
			( previous.meta?.cortext_document_icon ?? '' ),
	revisionFeaturedMediaChanged: ( current, previous ) =>
		Boolean( current && previous ) &&
		( current.featured_media ?? 0 ) !== ( previous.featured_media ?? 0 ),
	useRevisionedDocumentIdentity: () => ( {
		currentRevision: mockRevisions.current,
		previousRevision: mockRevisions.previous,
	} ),
} ) );

import RevisionChanges from '../../../src/components/RevisionChanges';

function makeRevision( overrides = {} ) {
	return {
		title: { raw: 'Lisbon' },
		featured_media: 0,
		meta: {},
		...overrides,
	};
}

function lines() {
	return within(
		screen.getByRole( 'list', { name: 'Changes in this version' } )
	).getAllByRole( 'listitem' );
}

describe( 'RevisionChanges', () => {
	beforeEach( () => {
		mockFields = [
			{ id: 'field-1', label: 'Status', cortextFieldType: 'text' },
			{ id: 'field-2', label: 'Trip', cortextFieldType: 'relation' },
			{ id: 'field-3', label: 'Total', cortextFieldType: 'rollup' },
		];
	} );

	it( 'lists each change with what it was before', () => {
		mockRevisions = {
			previous: makeRevision( { meta: { 'field-1': 'Idea' } } ),
			current: makeRevision( {
				title: { raw: 'Long weekend in Lisbon' },
				meta: {
					'field-1': 'Planning',
					'field-2': [ 4 ],
					'field-3': '9',
					cortext_document_icon: 'emoji:🧳',
				},
			} ),
		};

		render( <RevisionChanges postId={ 7 } postType="crtxt_document" /> );

		expect( lines().map( ( line ) => line.textContent ) ).toEqual( [
			'TitleLisbon→Long weekend in Lisbon',
			'IconEmpty→emoji:🧳',
			'StatusIdea→Planning',
			// Relations only kept IDs then, and computed values aren't kept.
			'TripChanged',
		] );
		expect( screen.getByText( 'Idea' ).closest( 'del' ) ).not.toBeNull();
		expect(
			screen.getByText( 'Planning' ).closest( 'ins' )
		).not.toBeNull();
	} );

	it( 'calls the title what the collection calls it', () => {
		mockFields = [ { id: 'title', label: 'Recipe' } ];
		mockRevisions = {
			previous: makeRevision(),
			current: makeRevision( { title: { raw: 'Porto' } } ),
		};

		render( <RevisionChanges postId={ 7 } postType="crtxt_document" /> );

		expect( lines().map( ( line ) => line.textContent ) ).toEqual( [
			'RecipeLisbon→Porto',
		] );
	} );

	it( 'shows five changes and opens the rest on request', () => {
		mockFields = [ 1, 2, 3, 4, 5, 6, 7 ].map( ( n ) => ( {
			id: `field-${ n }`,
			label: `Field ${ n }`,
			cortextFieldType: 'text',
		} ) );
		const meta = Object.fromEntries(
			mockFields.map( ( field ) => [ field.id, 'new' ] )
		);
		mockRevisions = {
			previous: makeRevision(),
			current: makeRevision( { meta } ),
		};

		render( <RevisionChanges postId={ 7 } postType="crtxt_document" /> );

		expect( lines() ).toHaveLength( 5 );
		fireEvent.click( screen.getByText( '2 more changes' ) );
		expect( lines() ).toHaveLength( 7 );
		expect( screen.queryByText( /more change/ ) ).toBeNull();
	} );

	it( 'points to the document when only the text changed', () => {
		mockRevisions = {
			previous: makeRevision( { content: { raw: 'Old text' } } ),
			current: makeRevision( { content: { raw: 'New text' } } ),
		};

		render( <RevisionChanges postId={ 7 } postType="crtxt_document" /> );

		expect(
			screen.getByText( 'Text changes are highlighted in the document.' )
		).toBeInTheDocument();
	} );

	it( 'says when nothing it shows changed', () => {
		mockRevisions = { previous: makeRevision(), current: makeRevision() };

		render( <RevisionChanges postId={ 7 } postType="crtxt_document" /> );

		expect( screen.getByText( 'No changes to show.' ) ).toBeInTheDocument();
	} );

	it( 'says the oldest version kept has nothing before it', () => {
		mockRevisions = { previous: null, current: makeRevision() };

		render(
			<RevisionChanges isOldest postId={ 7 } postType="crtxt_document" />
		);
		expect(
			screen.getByText( 'The oldest version kept.' )
		).toBeInTheDocument();
	} );

	it( 'shows nothing while the version before it loads', () => {
		mockRevisions = { previous: null, current: makeRevision() };

		const { container } = render(
			<RevisionChanges postId={ 7 } postType="crtxt_document" />
		);

		expect( container ).toBeEmptyDOMElement();
	} );

	it( 'ignores properties of a version saved before they were kept', () => {
		mockRevisions = {
			previous: makeRevision( { meta: { 'field-1': 'Idea' } } ),
			current: makeRevision( { cortext_carries_meta: false } ),
		};

		render( <RevisionChanges postId={ 7 } postType="crtxt_document" /> );

		expect( screen.getByText( 'No changes to show.' ) ).toBeInTheDocument();
	} );

	// The icon and cover helpers check the same flag; useRevisions.test.js
	// covers them.
	it( 'lists no properties against a version saved before they were kept', () => {
		mockRevisions = {
			previous: makeRevision( { cortext_carries_meta: false } ),
			current: makeRevision( { meta: { 'field-1': 'Planning' } } ),
		};

		render( <RevisionChanges postId={ 7 } postType="crtxt_document" /> );

		expect( screen.getByText( 'No changes to show.' ) ).toBeInTheDocument();
	} );
} );
