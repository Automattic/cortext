/**
 * Tests for `src/components/board/CardTitle.js`.
 */
import { render, screen } from '@testing-library/react';

import BoardCard from '../../../../src/components/board/BoardCard';
import CardTitle from '../../../../src/components/board/CardTitle';
import { titleField as buildTitleField } from '../../../../src/components/CollectionDataViewFields';

const titleField = {
	id: 'title',
	getValue: ( { item } ) => item.title,
	render: ( { item } ) => (
		<span>
			{ item.meta?.cortext_document_icon }
			{ item.title }
		</span>
	),
	rendersIcon: true,
};

describe( 'CardTitle', () => {
	it( 'shows the title with its icon', () => {
		render(
			<CardTitle
				item={ {
					title: 'Launch',
					meta: { cortext_document_icon: '🚀' },
				} }
				titleField={ titleField }
			/>
		);
		expect( screen.getByText( '🚀Launch' ) ).toBeInTheDocument();
		expect( screen.queryByText( '(untitled)' ) ).not.toBeInTheDocument();
	} );

	it( 'shows the icon alone, and names it for screen readers', () => {
		const { container } = render(
			<CardTitle
				item={ { title: '', meta: { cortext_document_icon: '🚀' } } }
				titleField={ titleField }
			/>
		);
		expect( screen.getByText( '🚀' ) ).toBeInTheDocument();
		expect(
			container.querySelector( '.components-visually-hidden' )
		).toHaveTextContent( '(untitled)' );
	} );

	it( 'says "(untitled)" when the title field draws no icon', () => {
		render(
			<CardTitle
				item={ { title: '', meta: { cortext_document_icon: '🚀' } } }
				titleField={ {
					...titleField,
					render: ( { item } ) => item.title,
					rendersIcon: undefined,
				} }
			/>
		);
		expect( screen.getByText( '(untitled)' ) ).toBeVisible();
	} );

	it( 'says "(untitled)" without a title or an icon', () => {
		render(
			<CardTitle
				item={ { title: '', meta: {} } }
				titleField={ titleField }
			/>
		);
		expect( screen.getByText( '(untitled)' ) ).toBeVisible();
	} );

	it( 'shows the icon on a board card with the app’s title field', () => {
		render(
			<BoardCard
				item={ {
					id: 1,
					title: { raw: '' },
					meta: {
						cortext_document_icon: JSON.stringify( {
							type: 'emoji',
							value: '🚀',
						} ),
					},
				} }
				titleField={ buildTitleField() }
				cardFields={ [] }
				onOpen={ jest.fn() }
			/>
		);
		const title = screen.getByRole( 'button', { name: '(untitled)' } );
		expect( title.querySelector( '.cortext-title-cell' ) ).not.toBeNull();
		expect( title ).toHaveTextContent( '🚀' );
	} );
} );
