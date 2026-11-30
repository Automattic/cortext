import { fireEvent, render, screen } from '@testing-library/react';

import CardPreviewPicker from '../../../src/components/CardPreviewPicker';

const filesField = {
	id: 'field-12',
	label: 'Scans',
	cortextFieldType: 'files',
};
const textField = { id: 'field-3', label: 'Notes', cortextFieldType: 'text' };

describe( 'CardPreviewPicker', () => {
	it( 'stays hidden when the collection has no files property', () => {
		const { container } = render(
			<CardPreviewPicker
				fields={ [ textField ] }
				mediaField="cover"
				onChange={ jest.fn() }
			/>
		);

		expect( container ).toBeEmptyDOMElement();
	} );

	it( 'switches the card preview to a files property', () => {
		const onChange = jest.fn();
		render(
			<CardPreviewPicker
				fields={ [ textField, filesField ] }
				mediaField="cover"
				onChange={ onChange }
			/>
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Card preview' } )
		);
		expect(
			screen.getByRole( 'menuitemradio', { name: 'Cover' } )
		).toHaveAttribute( 'aria-checked', 'true' );
		fireEvent.click(
			screen.getByRole( 'menuitemradio', { name: 'Scans' } )
		);

		expect( onChange ).toHaveBeenCalledWith( 'preview-field-12' );
	} );
} );
