import { getInspectorScope } from '../../../src/hooks/useInspectorScope';

const selectFor = ( isNarrow ) => () => ( {
	isViewportMatch: ( query ) => query === '< medium' && isNarrow,
} );

describe( 'getInspectorScope', () => {
	it( 'keeps narrow screens apart from the state saved for wide ones', () => {
		expect( getInspectorScope( selectFor( false ) ) ).toBe( 'cortext' );
		expect( getInspectorScope( selectFor( true ) ) ).not.toBe( 'cortext' );
	} );
} );
