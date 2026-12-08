const mockGetAbility = jest.fn();
const mockExecuteAbility = jest.fn();
let mockReadyReads = 0;

jest.mock(
	'@wordpress/abilities',
	() => ( {
		getAbility: ( ...args ) => mockGetAbility( ...args ),
		executeAbility: ( ...args ) => mockExecuteAbility( ...args ),
	} ),
	{ virtual: true }
);

jest.mock(
	'@wordpress/core-abilities',
	() => ( {
		get ready() {
			mockReadyReads++;
			return Promise.resolve();
		},
	} ),
	{ virtual: true }
);

let runAbility;
let preloadAbilities;

beforeEach( () => {
	jest.isolateModules( () => {
		// The global setup mocks runAbility for every other test.
		( { runAbility, preloadAbilities } = jest.requireActual(
			'../../../src/abilities/runAbility'
		) );
	} );
	mockGetAbility.mockReset();
	mockExecuteAbility.mockReset();
	mockReadyReads = 0;
} );

describe( 'runAbility', () => {
	it( 'runs a registered ability', async () => {
		mockGetAbility.mockReturnValue( { name: 'cortext/archive-document' } );
		mockExecuteAbility.mockResolvedValue( { archived: true } );

		await expect(
			runAbility( 'cortext/archive-document', { id: 7 } )
		).resolves.toEqual( { archived: true } );
		expect( mockExecuteAbility ).toHaveBeenCalledWith(
			'cortext/archive-document',
			{ id: 7 }
		);
	} );

	it( 'reports a missing ability without running anything', async () => {
		mockGetAbility.mockReturnValue( undefined );

		await expect(
			runAbility( 'cortext/archive-document', { id: 7 } )
		).rejects.toThrow(
			"Couldn't run this action. Reload the page and try again."
		);
		expect( mockExecuteAbility ).not.toHaveBeenCalled();
	} );

	it( 'keeps a loaded client between actions', async () => {
		mockGetAbility.mockReturnValue( { name: 'cortext/archive-document' } );
		mockExecuteAbility.mockResolvedValue( {} );

		await runAbility( 'cortext/archive-document', { id: 7 } );
		await runAbility( 'cortext/archive-document', { id: 8 } );

		expect( mockReadyReads ).toBe( 1 );
	} );

	it( 'preloads the client for the next action', async () => {
		mockGetAbility.mockReturnValue( { name: 'cortext/archive-document' } );
		mockExecuteAbility.mockResolvedValue( {} );

		preloadAbilities();
		await runAbility( 'cortext/archive-document', { id: 7 } );

		expect( mockReadyReads ).toBe( 1 );
	} );
} );
