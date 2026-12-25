import { render, screen, fireEvent } from '@testing-library/react';

jest.mock( '@wordpress/block-editor', () => ( {
	InspectorControls: ( { children } ) => <div>{ children }</div>,
} ) );
jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	PanelBody: ( { children } ) => <div>{ children }</div>,
} ) );
jest.mock( '../../src/blocks/data-view/CollectionPicker', () => ( {
	__esModule: true,
	default: ( { onSelect, query } ) => (
		<button onClick={ () => onSelect( 41 ) }>
			{ `Books (${ query.status })` }
		</button>
	),
} ) );

import {
	collectionVariation,
	QUERY_ARG,
	VARIATION_NAME,
	withCollectionPicker,
} from '../../src/collection-query/variation';

const BlockEdit = () => <p>Query Loop</p>;
const Edit = withCollectionPicker( BlockEdit );

describe( 'Collection Query Loop variation', () => {
	it( 'queries Cortext documents of one collection', () => {
		expect( collectionVariation.attributes ).toMatchObject( {
			namespace: VARIATION_NAME,
			query: { postType: 'crtxt_document', [ QUERY_ARG ]: 0 },
		} );
		expect( collectionVariation.isActive ).toEqual( [ 'namespace' ] );
	} );

	it( 'leaves other Query Loops alone', () => {
		render(
			<Edit
				name="core/query"
				attributes={ { query: {} } }
				setAttributes={ jest.fn() }
			/>
		);

		expect( screen.getByText( 'Query Loop' ) ).toBeInTheDocument();
		expect( screen.queryByRole( 'button' ) ).toBeNull();
	} );

	it( 'stores the picked collection in the query', () => {
		const setAttributes = jest.fn();
		render(
			<Edit
				name="core/query"
				attributes={ {
					namespace: VARIATION_NAME,
					query: { postType: 'crtxt_document', [ QUERY_ARG ]: 0 },
				} }
				setAttributes={ setAttributes }
			/>
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Books (publish)' } )
		);

		expect( setAttributes ).toHaveBeenCalledWith( {
			query: { postType: 'crtxt_document', [ QUERY_ARG ]: 41 },
		} );
	} );
} );
