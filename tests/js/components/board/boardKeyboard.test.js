import { boardKeyboardCoordinates } from '../../../../src/components/board/boardKeyboard';

const columns = new Map( [
	[ 'todo', { left: 0, width: 200 } ],
	[ 'doing', { left: 220, width: 200 } ],
	[ 'done', { left: 440, width: 200 } ],
] );

function move( code, collisionLeft ) {
	const event = { code, preventDefault: jest.fn() };
	const coordinates = boardKeyboardCoordinates( event, {
		active: 'card',
		currentCoordinates: { x: 10, y: 50 },
		context: {
			collisionRect: {
				left: collisionLeft,
				width: 200,
				top: 40,
				height: 80,
			},
			droppableRects: columns,
			droppableContainers: {
				getEnabled: () =>
					[ ...columns.keys() ].map( ( id ) => ( { id } ) ),
			},
		},
	} );
	return { coordinates, event };
}

describe( 'boardKeyboardCoordinates', () => {
	it( 'carries the card to the next column on either side', () => {
		expect( move( 'ArrowRight', 0 ).coordinates ).toEqual( {
			x: 230,
			y: 50,
		} );
		expect( move( 'ArrowLeft', 440 ).coordinates ).toEqual( {
			x: -210,
			y: 50,
		} );
	} );

	it( 'stays put past the last column', () => {
		const { coordinates, event } = move( 'ArrowRight', 440 );

		expect( coordinates ).toEqual( { x: 10, y: 50 } );
		expect( event.preventDefault ).toHaveBeenCalled();
	} );

	it( 'moves up and down in small steps', () => {
		expect( move( 'ArrowDown', 0 ).coordinates ).toEqual( {
			x: 10,
			y: 75,
		} );
	} );
} );
