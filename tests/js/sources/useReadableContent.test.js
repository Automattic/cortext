/**
 * Tests for `src/sources/useReadableContent.js`: a synced document's disabled
 * blocks can be read, and the block editor doesn't hear about it.
 */

import { fireEvent, render, screen } from '@testing-library/react';

import useReadableContent from '../../../src/sources/useReadableContent';

const onFocus = jest.fn();

function Document( { isActive } ) {
	return (
		<div ref={ useReadableContent( isActive ) }>
			<div
				className="is-editing-disabled"
				data-type="cortext/document-icon"
				data-testid="icon"
				{ ...{ inert: '' } }
			/>
			<details
				className="is-editing-disabled"
				data-type="core/details"
				data-testid="fold"
				onFocus={ onFocus }
				{ ...{ inert: '' } }
			>
				<summary>
					<span
						role="textbox"
						aria-label="Write summary"
						contentEditable
						suppressContentEditableWarning
					>
						Show 3 more comments
					</span>
				</summary>
				<a href="https://github.com/o/r">Repository</a>
			</details>
		</div>
	);
}

beforeEach( () => {
	onFocus.mockReset();
	window.open = jest.fn();
} );

it( 'makes locked content readable, except for the header blocks', () => {
	render( <Document isActive /> );

	expect( screen.getByTestId( 'fold' ) ).not.toHaveAttribute( 'inert' );
	expect( screen.queryByRole( 'textbox' ) ).toBeNull();
	expect( screen.getByText( 'Show 3 more comments' ) ).toHaveAttribute(
		'contenteditable',
		'false'
	);
	expect( screen.getByTestId( 'icon' ) ).toHaveAttribute( 'inert' );
} );

it( 'opens links in a tab of their own and keeps focus from the editor', () => {
	render( <Document isActive /> );
	const link = screen.getByText( 'Repository' );

	fireEvent.focusIn( link );
	fireEvent.click( link );

	expect( onFocus ).not.toHaveBeenCalled();
	expect( window.open ).toHaveBeenCalledWith(
		'https://github.com/o/r',
		'_blank',
		'noopener,noreferrer'
	);
} );

it( 'moves through links and folds with Tab', () => {
	render( <Document isActive /> );
	const summary = screen.getByText( 'Show 3 more comments' ).parentElement;
	const link = screen.getByText( 'Repository' );
	screen.getByTestId( 'fold' ).open = true;

	summary.focus();
	fireEvent.keyDown( summary, { key: 'Tab' } );
	expect( link ).toHaveFocus();

	fireEvent.keyDown( link, { key: 'Tab', shiftKey: true } );
	expect( summary ).toHaveFocus();
} );

it( 'leaves any other document alone', () => {
	render( <Document isActive={ false } /> );

	expect( screen.getByTestId( 'fold' ) ).toHaveAttribute( 'inert' );
} );
