// The filter is tested on its own: the block toolbar slot and the comment
// button are stand-ins, so only the decision to show the button is real.
jest.mock( '@wordpress/block-editor', () => ( {
	BlockControls: ( { children } ) => children,
} ) );
jest.mock( '@wordpress/editor', () => ( { store: 'core/editor' } ) );
jest.mock( '../../../src/components/comments/BlockCommentButton', () => () => (
	<button>Comment</button>
) );

jest.mock( '../../../src/lock-unlock', () => ( {
	unlock: ( store ) => store,
} ) );

let mockPost = {};
// The real selector reads core-data; this one keeps its contract: a state
// for a read-only document, null otherwise.
jest.mock( '../../../src/documents/readOnlyStore', () => ( {
	selectCurrentPostReadOnlyState: ( select ) =>
		select( 'core/editor' ).getCurrentPostAttribute( 'cortext_frozen' )
			? 'frozen'
			: null,
} ) );
jest.mock( '@wordpress/data', () => ( {
	useDispatch: () => ( {} ),
	useSelect: ( selector ) =>
		selector( () => ( {
			getCurrentPostId: () => 9,
			isRevisionsMode: () => Boolean( mockPost.isRevision ),
			getCurrentPostType: () => mockPost.type ?? 'crtxt_document',
			getCurrentPostAttribute: ( key ) => mockPost[ key ],
		} ) ),
} ) );

import { render, screen } from '@testing-library/react';
import { applyFilters } from '@wordpress/hooks';

import '../../../src/components/comments/blockComments';

const BlockEdit = applyFilters( 'editor.BlockEdit', () => <p>Block</p> );

describe( 'block comment button', () => {
	it( 'shows on a selected block of an editable document', () => {
		mockPost = { status: 'private', cortext_frozen: null };
		render(
			<BlockEdit name="core/paragraph" isSelected attributes={ {} } />
		);

		expect(
			screen.getByRole( 'button', { name: 'Comment' } )
		).toBeInTheDocument();
	} );

	it( 'stays away from read-only documents', () => {
		mockPost = { status: 'private', cortext_frozen: { frozen_by: 1 } };
		render(
			<BlockEdit name="core/paragraph" isSelected attributes={ {} } />
		);

		expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
	} );

	it( 'stays away from templates', () => {
		mockPost = { type: 'crtxt_template', status: 'draft' };
		render(
			<BlockEdit name="core/paragraph" isSelected attributes={ {} } />
		);

		expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
	} );

	it( 'stays away while an earlier version is shown', () => {
		mockPost = { status: 'private', isRevision: true };
		render(
			<BlockEdit name="core/paragraph" isSelected attributes={ {} } />
		);

		expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
	} );

	it( 'stays away from the document header', () => {
		mockPost = { status: 'private', cortext_frozen: null };
		render(
			<BlockEdit name="core/post-title" isSelected attributes={ {} } />
		);

		expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
	} );
} );
