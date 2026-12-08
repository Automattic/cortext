import { act, fireEvent, render, screen } from '@testing-library/react';

jest.mock( '@wordpress/components', () => {
	const { createElement, forwardRef } = require( '@wordpress/element' );

	const Button = forwardRef( ( props, ref ) => {
		const { children, label, onClick, ...rest } = props;
		return createElement(
			'button',
			{
				ref,
				type: 'button',
				onClick,
				'aria-label': label,
				...rest,
			},
			children ?? label
		);
	} );
	Button.displayName = 'Button';

	const Popover = ( { children } ) => createElement( 'div', null, children );

	return {
		__esModule: true,
		Button,
		Popover,
	};
} );

jest.mock( '../../../src/components/fields/EditOptionsPopover', () => ( {
	__esModule: true,
	default: ( { initialOptions, onPick } ) => (
		<div>
			{ initialOptions.map( ( option ) => (
				<button
					key={ option.value }
					type="button"
					onClick={ () => onPick( option.value ) }
				>
					{ option.label }
				</button>
			) ) }
		</div>
	),
} ) );

import MultiselectEdit from '../../../src/components/MultiselectEdit';

describe( 'MultiselectEdit', () => {
	it( 'keeps rapid toggles based on the local selected values', () => {
		const onSave = jest.fn();
		render(
			<MultiselectEdit
				recordId={ 7 }
				value={ [] }
				elements={ [
					{ value: 'a', label: 'A' },
					{ value: 'b', label: 'B' },
				] }
				onSave={ onSave }
				onCancel={ jest.fn() }
				label="Tags"
			/>
		);

		fireEvent.click( screen.getByRole( 'button', { name: 'A' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'B' } ) );

		expect( onSave ).toHaveBeenNthCalledWith( 1, [ 'a' ] );
		expect( onSave ).toHaveBeenNthCalledWith( 2, [ 'a', 'b' ] );
	} );

	it( 'syncs local selections when the row value changes while open', () => {
		const onSave = jest.fn();
		const { rerender } = render(
			<MultiselectEdit
				recordId={ 7 }
				value={ [ 'removed' ] }
				elements={ [
					{ value: 'removed', label: 'Removed' },
					{ value: 'b', label: 'B' },
				] }
				onSave={ onSave }
				onCancel={ jest.fn() }
				label="Tags"
			/>
		);

		rerender(
			<MultiselectEdit
				recordId={ 7 }
				value={ [] }
				elements={ [
					{ value: 'removed', label: 'Removed' },
					{ value: 'b', label: 'B' },
				] }
				onSave={ onSave }
				onCancel={ jest.fn() }
				label="Tags"
			/>
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'B' } ) );

		expect( onSave ).toHaveBeenCalledWith( [ 'b' ] );
	} );

	it( 'keeps a toggle made while an earlier save returns', async () => {
		const elements = [
			{ value: 'a', label: 'A' },
			{ value: 'b', label: 'B' },
			{ value: 'c', label: 'C' },
			{ value: 'd', label: 'D' },
		];
		const saves = [];
		const onSave = jest.fn(
			() => new Promise( ( resolve ) => saves.push( resolve ) )
		);
		const props = {
			recordId: 7,
			elements,
			onSave,
			onCancel: jest.fn(),
			label: 'Tags',
		};
		const { rerender } = render(
			<MultiselectEdit { ...props } value={ [ 'a' ] } />
		);

		fireEvent.click( screen.getByRole( 'button', { name: 'B' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'C' } ) );
		// The first save returns and the row takes its value.
		rerender( <MultiselectEdit { ...props } value={ [ 'a', 'b' ] } /> );
		await act( async () => saves[ 0 ]( true ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'D' } ) );

		expect( onSave ).toHaveBeenLastCalledWith( [ 'a', 'b', 'c', 'd' ] );
	} );

	it( 'goes back to the saved values when a save fails', async () => {
		const onSave = jest.fn().mockResolvedValue( false );
		render(
			<MultiselectEdit
				recordId={ 7 }
				value={ [ 'a' ] }
				elements={ [
					{ value: 'a', label: 'A' },
					{ value: 'b', label: 'B' },
					{ value: 'c', label: 'C' },
				] }
				onSave={ onSave }
				onCancel={ jest.fn() }
				label="Tags"
			/>
		);

		await act( async () =>
			fireEvent.click( screen.getByRole( 'button', { name: 'B' } ) )
		);
		await act( async () =>
			fireEvent.click( screen.getByRole( 'button', { name: 'C' } ) )
		);

		expect( onSave ).toHaveBeenLastCalledWith( [ 'a', 'c' ] );
	} );
} );
