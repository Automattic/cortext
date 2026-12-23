import Character from '../components/Character';
import useLooks from '../hooks/useLooks';

// Where the accent sits among a palette's swatches.
const ACCENT = 3;

// The character with the looks' accents on its page, in the order of the tiles
// below it, pointing at the one in use.
export default function WelcomeCharacter() {
	const { looks, look } = useLooks();
	const index = looks.findIndex( ( { id } ) => id === look?.id );

	return (
		<Character
			state="welcome"
			choice={ index < 0 ? undefined : index }
			options={ looks.map(
				( { palette } ) => palette?.swatches?.[ ACCENT ]
			) }
		/>
	);
}
