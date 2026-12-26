import { fireEvent, render, renderHook, screen } from '@testing-library/react';

let mockCurrentId = 2;

jest.mock( '../../../src/hooks/useRevisions', () => ( {
	useRevisionAuthor: ( id ) => ( {
		user: id === 5 ? { name: 'Ada' } : undefined,
	} ),
	useRevisionControls: () => ( { currentRevisionId: mockCurrentId } ),
	useRevisions: () => ( {
		data: [
			{ id: 3, author: 5, date: '2025-03-06T09:05:00Z' },
			{ id: 2, author: 5, date: '2025-03-05T09:05:00Z' },
			{ id: 1, author: 9, date: '2025-03-04T09:05:00Z' },
		],
		revisionKey: 'id',
	} ),
} ) );
jest.mock( '../../../src/hooks/revisionProperties', () => ( {
	revisionIdentifier: ( revision, key ) => revision?.[ key ],
} ) );

import RevisionSteps, {
	useOpenVersion,
} from '../../../src/components/RevisionSteps';

const older = () => screen.getByRole( 'button', { name: 'Older version' } );
const newer = () => screen.getByRole( 'button', { name: 'Newer version' } );
const openVersion = ( id ) => {
	mockCurrentId = id;
	return renderHook( () =>
		useOpenVersion( { postId: 7, postType: 'crtxt_document' } )
	).result.current;
};

describe( 'useOpenVersion', () => {
	it( 'has who saved the version, where it is and what is beside it', () => {
		expect( openVersion( 2 ) ).toEqual( {
			author: 'Ada',
			date: '2025-03-05T09:05:00Z',
			position: 'Version 2 of 3',
			isCurrent: false,
			olderId: 1,
			newerId: 3,
		} );
		expect( openVersion( 3 ).isCurrent ).toBe( true );
	} );

	it( 'says so when the author is not known', () => {
		expect( openVersion( 1 ).author ).toBe( 'Unknown author' );
	} );

	it( 'has nothing until the version is in the list', () => {
		expect( openVersion( 9 ) ).toBeNull();
	} );
} );

describe( 'RevisionSteps', () => {
	const selectRevision = jest.fn();
	const steps = ( id, note ) => (
		<RevisionSteps
			version={ openVersion( id ) }
			note={ note }
			selectRevision={ selectRevision }
		/>
	);

	beforeEach( () => {
		selectRevision.mockClear();
		window.HTMLElement.prototype.animate = jest.fn();
	} );

	it( 'goes to the version before and the one after', () => {
		render( steps( 2 ) );
		expect( screen.getByText( 'Ada' ) ).toBeInTheDocument();
		fireEvent.click( older() );
		expect( selectRevision ).toHaveBeenLastCalledWith( 1 );
		fireEvent.click( newer() );
		expect( selectRevision ).toHaveBeenLastCalledWith( 3 );
	} );

	it( 'puts what sets the version apart before its date', () => {
		render( steps( 3, 'Current' ) );
		expect( screen.getByText( /^Current · Mar 6, 2025/ ) ).toBeVisible();
	} );

	it( 'stops at both ends, where its buttons keep focus', () => {
		const { rerender } = render( steps( 1 ) );
		expect( older() ).toHaveAttribute( 'aria-disabled', 'true' );
		expect( newer() ).not.toHaveAttribute( 'aria-disabled', 'true' );

		rerender( steps( 3 ) );
		expect( older() ).not.toHaveAttribute( 'aria-disabled', 'true' );
		expect( newer() ).toHaveAttribute( 'aria-disabled', 'true' );
		fireEvent.click( newer() );
		expect( selectRevision ).not.toHaveBeenCalled();
	} );
} );
