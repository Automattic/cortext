import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';

let mockActivity = null;
const mockHideFromAi = jest.fn();
const mockFetchHiddenWith = jest.fn();

jest.mock( '../../../src/settings', () => ( { hasAiActivity: () => true } ) );
jest.mock( '../../../src/hooks/useAiActivity', () => ( {
	__esModule: true,
	default: () => mockActivity,
	isReadingNow: () => false,
	hideFromAi: ( ...args ) => mockHideFromAi( ...args ),
	fetchHiddenWith: ( ...args ) => mockFetchHiddenWith( ...args ),
} ) );

import { AiDocumentPanel } from '../../../src/components/aiTools/AiDocument';

const team = { id: 7, title: 'Team' };

async function openPanel() {
	await act( async () => {
		render( <AiDocumentPanel postId={ 9 } /> );
	} );
	await act( async () => {
		fireEvent.click( screen.getByRole( 'button', { name: 'AI apps' } ) );
	} );
	return screen.getByRole( 'checkbox', { name: 'Hide from AI apps' } );
}

beforeEach( () => {
	jest.clearAllMocks();
	mockActivity = { connections: [], sessions: [], hidden: [ team ] };
} );

test( 'a document inside a hidden one says so, and can not be shown on its own', async () => {
	mockFetchHiddenWith.mockResolvedValue( team );
	const hide = await openPanel();

	expect( mockFetchHiddenWith ).toHaveBeenCalledWith( 9 );
	expect( hide ).toBeChecked();
	expect( hide ).toBeDisabled();
	expect( hide ).toHaveAccessibleDescription(
		'Hidden because “Team” is hidden.'
	);
} );

test( 'does not say an app can read it before it is known', async () => {
	mockFetchHiddenWith.mockReturnValue( new Promise( () => {} ) );

	expect( await openPanel() ).toBeDisabled();
} );

test( 'any other document can be hidden', async () => {
	mockFetchHiddenWith.mockResolvedValue( null );
	const hide = await openPanel();

	expect( hide ).not.toBeChecked();
	fireEvent.click( hide );
	expect( mockHideFromAi ).toHaveBeenCalledWith( 9, true );
} );

test( 'asks for nothing while no document is hidden', async () => {
	mockActivity.hidden = [];

	expect( await openPanel() ).toBeEnabled();
	expect( mockFetchHiddenWith ).not.toHaveBeenCalled();
} );
