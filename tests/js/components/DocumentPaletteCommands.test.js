import { render, screen } from '@testing-library/react';

import DocumentPaletteCommands from '../../../src/components/DocumentPaletteCommands';

const mockUseCommand = jest.fn();
const mockActions = { rename: jest.fn() };
let mockRecord;

jest.mock( '@wordpress/commands', () => ( {
	useCommand: ( command ) => mockUseCommand( command ),
} ) );
jest.mock( '@tanstack/react-router', () => ( {
	useNavigate: () => jest.fn(),
} ) );
jest.mock( '../../../src/documents', () => ( {
	DocumentsProvider: ( { children } ) => children,
	useDocumentActions: () => mockActions,
	useFavoriteToggle: () => ( { isFavorite: () => false } ),
} ) );
jest.mock( '../../../src/components/paletteCommandUtils', () => ( {
	ACTIVE_STATUSES: [ 'draft', 'private', 'publish' ],
	CONTEXT: 'root',
	PromptItem: ( { label, onSelect } ) => (
		<button onClick={ onSelect }>{ label }</button>
	),
	useCopyToClipboard: () => jest.fn(),
	useOpenDocument: () => ( { record: mockRecord, canUpdate: true } ),
	useRunFromPalette: () => ( close, action ) => action(),
} ) );
jest.mock( '../../../src/components/CreatePaletteCommands', () => () => null );
jest.mock( '../../../src/components/PublishPaletteCommands', () => () => null );
jest.mock(
	'../../../src/components/palette/DocumentIdentityCommands',
	() => () => null
);
jest.mock( '../../../src/components/DocumentVisibilityHost', () => ( {
	openDocumentVisibility: jest.fn(),
} ) );

describe( 'Rename from the command palette', () => {
	it.each( [
		[ 'Sales&regions', 'Sales&regions', 'Sales&regions 2027' ],
		[ 'R&amp;D', 'R&D', 'R&amp;D 2027' ],
	] )( 'keeps the symbols in %s', ( raw, shown, saved ) => {
		mockRecord = { id: 7, status: 'private', title: { raw } };
		const openPrompt = jest.fn();
		render( <DocumentPaletteCommands openPrompt={ openPrompt } /> );
		mockUseCommand.mock.calls
			.findLast(
				( [ { name } ] ) => name === 'cortext/action/rename'
			)[ 0 ]
			.callback();

		const { initialSearch, renderItems } = openPrompt.mock.calls[ 0 ][ 0 ];
		expect( initialSearch ).toBe( shown );
		const close = jest.fn();
		expect( renderItems( { search: shown, close } ) ).toBeNull();

		render( renderItems( { search: `${ shown } 2027`, close } ) );
		screen
			.getByRole( 'button', { name: `Rename to “${ shown } 2027”` } )
			.click();
		expect( mockActions.rename ).toHaveBeenLastCalledWith(
			mockRecord,
			saved
		);
	} );
} );
