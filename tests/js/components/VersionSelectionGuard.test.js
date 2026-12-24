/**
 * Tests for `src/components/VersionSelectionGuard.js`.
 */
import { store as blockEditorStore } from '@wordpress/block-editor';
import { createRegistry, RegistryProvider } from '@wordpress/data';
import { act, fireEvent, render, screen } from '@testing-library/react';

import VersionSelectionGuard from '../../../src/components/VersionSelectionGuard';

describe( 'VersionSelectionGuard', () => {
	it( 'keeps the blocks of a version unselected, until it closes', () => {
		const registry = createRegistry();
		registry.register( blockEditorStore );
		const { resetBlocks, selectBlock } =
			registry.dispatch( blockEditorStore );
		const selected = () =>
			registry.select( blockEditorStore ).getSelectedBlockClientId();
		const blocks = [ 'one', 'two' ].map( ( clientId ) => ( {
			clientId,
			name: 'core/paragraph',
			attributes: {},
			innerBlocks: [],
		} ) );
		act( () => {
			resetBlocks( blocks );
			selectBlock( 'one' );
		} );

		// The editor selects the block that takes focus this way.
		const onFocusIn = jest.fn();
		const canvas = ( isVersion ) => (
			<RegistryProvider value={ registry }>
				{ isVersion && <VersionSelectionGuard /> }
				<div data-block="two" onFocus={ onFocusIn }>
					Text
				</div>
			</RegistryProvider>
		);
		const { rerender } = render( canvas( true ) );
		expect( selected() ).toBeNull();

		act( () => {
			selectBlock( 'two' );
		} );
		expect( selected() ).toBeNull();
		fireEvent.focusIn( screen.getByText( 'Text' ) );
		expect( onFocusIn ).not.toHaveBeenCalled();

		rerender( canvas( false ) );
		act( () => {
			selectBlock( 'two' );
		} );
		expect( selected() ).toBe( 'two' );
		fireEvent.focusIn( screen.getByText( 'Text' ) );
		expect( onFocusIn ).toHaveBeenCalled();
	} );
} );
