import STEPS from '../../../src/tour/steps';

const createDocument = STEPS.find( ( step ) => step.id === 'create-document' );
const onDocument = {
	screen: 'document',
	lifecycle: null,
	isCollection: false,
};

afterEach( () => {
	delete window.cortextSettings;
} );

describe( 'create-document', () => {
	it( 'asks for a first document on a document of one’s own', () => {
		window.cortextSettings = { sampleContent: false };
		expect( createDocument.when( onDocument ) ).toBe( true );
	} );

	it( 'waits while the demo pages are still there', () => {
		window.cortextSettings = { sampleContent: true };
		expect( createDocument.when( onDocument ) ).toBe( false );
	} );

	it( 'stays off collections and documents in Trash', () => {
		window.cortextSettings = { sampleContent: false };
		expect(
			createDocument.when( { ...onDocument, isCollection: true } )
		).toBe( false );
		expect(
			createDocument.when( { ...onDocument, lifecycle: 'trash' } )
		).toBe( false );
	} );
} );
