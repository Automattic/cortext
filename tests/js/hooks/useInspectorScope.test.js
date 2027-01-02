import { getInspectorScope } from '../../../src/hooks/useInspectorScope';
import { updateAppearanceState } from '../../../src/theming/appearanceStore';

const selectFor =
	( { isNarrow = false, isInspectorOpen = false } ) =>
	() => ( {
		isViewportMatch: ( query ) => query === '< medium' && isNarrow,
		getActiveComplementaryArea: () =>
			isInspectorOpen ? 'document' : null,
	} );

describe( 'getInspectorScope', () => {
	afterEach( () =>
		updateAppearanceState( { isOpen: false, isPreviewing: false } )
	);

	it( 'keeps narrow screens apart from the state saved for wide ones', () => {
		expect( getInspectorScope( selectFor( {} ) ) ).toBe( 'cortext' );
		expect( getInspectorScope( selectFor( { isNarrow: true } ) ) ).not.toBe(
			'cortext'
		);
	} );

	it( 'opens a closed inspector in Appearance without saving it as open', () => {
		updateAppearanceState( { isOpen: true, isPreviewing: true } );

		expect( getInspectorScope( selectFor( {} ) ) ).toBe(
			'cortext-preview'
		);
		expect(
			getInspectorScope( selectFor( { isInspectorOpen: true } ) )
		).toBe( 'cortext' );
	} );

	it( 'leaves it closed in the first visit', () => {
		updateAppearanceState( { isPreviewing: true } );

		expect( getInspectorScope( selectFor( {} ) ) ).toBe( 'cortext' );
	} );
} );
