import { __, _n, sprintf } from '@wordpress/i18n';
import { useState } from '@wordpress/element';
import {
	Button,
	CheckboxControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';

// The post types with Secure Custom Fields, each with how many posts it
// brings. The ones picked import together, so relations between them come
// along.
export default function SCFPicker( { postTypes, onImport } ) {
	const [ picked, setPicked ] = useState( [] );

	const toggle = ( postType, checked ) =>
		setPicked( ( prev ) =>
			checked
				? [ ...prev, postType ]
				: prev.filter( ( type ) => type !== postType )
		);

	const start = () => {
		const labels = postTypes
			.filter( ( type ) => picked.includes( type.post_type ) )
			.map( ( type ) => type.label );
		onImport( picked, labels.join( ', ' ) );
		setPicked( [] );
	};

	return (
		<VStack spacing={ 4 } alignment="left">
			<VStack spacing={ 2 }>
				<Heading level={ 2 }>
					{ __( 'What should we bring over?', 'cortext' ) }
				</Heading>
				<Text variant="muted">
					{ __(
						'Each post type becomes a collection. Import again any time to pick up what changed.',
						'cortext'
					) }
				</Text>
			</VStack>
			{ postTypes.length === 0 && (
				<Text>
					{ __( 'No post type has fields to import.', 'cortext' ) }
				</Text>
			) }
			{ postTypes.map( ( type ) => (
				<CheckboxControl
					key={ type.post_type }
					__nextHasNoMarginBottom
					checked={ picked.includes( type.post_type ) }
					onChange={ ( checked ) =>
						toggle( type.post_type, checked )
					}
					label={ type.label }
					help={ sprintf(
						/* translators: %d: number of posts. */
						_n( '%d post', '%d posts', type.count, 'cortext' ),
						type.count
					) }
				/>
			) ) }
			<Button
				variant="primary"
				disabled={ picked.length === 0 }
				onClick={ start }
			>
				{ __( 'Import', 'cortext' ) }
			</Button>
		</VStack>
	);
}
