import {
	Button,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { useEntityRecord } from '@wordpress/core-data';
import { useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { plus } from '@wordpress/icons';

import './TemplatesPane.scss';

import TemplatesList from './TemplatesList';
import {
	TEMPLATE_KIND_PAGE,
	TEMPLATE_KIND_ROW,
	useCreateFromTemplateAndOpen,
	useCreateTemplate,
	useOpenTemplate,
	useTemplatesTitles,
} from '../templates';
import { titleText } from '../documents/title';

/**
 * The templates list as a page: a collection's templates, or the ones in the
 * sidebar's New menu when there's no collection.
 *
 * @param {Object}  props
 * @param {?number} props.collectionId Collection, or null.
 * @param {boolean} props.isActive     Whether the pane is on screen.
 */
export default function TemplatesPane( { collectionId = null, isActive } ) {
	const kind = collectionId ? TEMPLATE_KIND_ROW : TEMPLATE_KIND_PAGE;
	const openTemplate = useOpenTemplate();
	const createFromTemplateAndOpen = useCreateFromTemplateAndOpen();
	const createTemplate = useCreateTemplate();
	const titles = useTemplatesTitles( collectionId );
	const [ error, setError ] = useState( null );
	const [ isCreating, setIsCreating ] = useState( false );
	const { record: collection } = useEntityRecord(
		'postType',
		'crtxt_document',
		collectionId ?? 0,
		{ enabled: Boolean( collectionId ) }
	);

	const create = async () => {
		setError( null );
		setIsCreating( true );
		try {
			await createTemplate( { kind, collectionId } );
		} catch ( caught ) {
			setError(
				caught?.message ??
					__( "Couldn't create the template.", 'cortext' )
			);
		} finally {
			setIsCreating( false );
		}
	};

	const description = collectionId
		? sprintf(
				/* translators: %s: collection title. */
				__(
					'Documents you add to %s can start from one of these.',
					'cortext'
				),
				titleText( collection?.title ) ||
					__( 'this collection', 'cortext' )
		  )
		: __(
				'Documents you add from the sidebar can start from one of these.',
				'cortext'
		  );

	return (
		<VStack
			className="cortext-templates-pane"
			spacing={ 5 }
			justify="flex-start"
		>
			<HStack alignment="topLeft" justify="space-between">
				<VStack spacing={ 1 }>
					<Heading level={ 2 }>{ titles.manage }</Heading>
					<Text className="cortext-templates-pane__description">
						{ description }
					</Text>
				</VStack>
				<Button
					icon={ plus }
					variant="secondary"
					size="compact"
					onClick={ create }
					isBusy={ isCreating }
					disabled={ isCreating }
				>
					{ __( 'New template', 'cortext' ) }
				</Button>
			</HStack>
			{ isActive ? (
				<TemplatesList
					key={ `${ kind }:${ collectionId }` }
					kind={ kind }
					collectionId={ collectionId }
					onEdit={ ( templateId ) =>
						openTemplate( templateId, { collectionId } )
					}
					onUse={ async ( template ) => {
						setError( null );
						try {
							await createFromTemplateAndOpen( template, {
								collectionId,
							} );
						} catch ( caught ) {
							setError(
								caught?.message ??
									__(
										"Couldn't create a document.",
										'cortext'
									)
							);
						}
					} }
					error={ error }
					onDismissError={ () => setError( null ) }
				/>
			) : null }
		</VStack>
	);
}
