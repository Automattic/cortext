import { render, screen } from '@testing-library/react';

import Badge from '../../../src/components/Badge';

describe( 'Badge', () => {
	it( 'is a label by default', () => {
		render( <Badge>Default</Badge> );
		expect( screen.getByText( 'Default' ) ).toHaveClass(
			'cortext-badge',
			'is-label'
		);
	} );

	it.each( [ 'counter', 'error', 'done' ] )(
		'takes the %s variant',
		( variant ) => {
			render( <Badge variant={ variant }>1</Badge> );
			const badge = screen.getByText( '1' );
			expect( badge ).toHaveClass( 'cortext-badge', `is-${ variant }` );
			expect( badge ).not.toHaveClass( 'is-label' );
		}
	);

	it( 'keeps its own class and passes other props through', () => {
		render(
			<Badge
				variant="counter"
				className="cortext-extra"
				aria-label="3 properties"
			>
				3
			</Badge>
		);
		const badge = screen.getByLabelText( '3 properties' );
		expect( badge ).toHaveClass( 'cortext-badge', 'cortext-extra' );
		expect( badge ).toHaveTextContent( '3' );
	} );
} );
