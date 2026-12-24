import { Button, Notice, PanelBody } from '@wordpress/components';
import { __, _n, sprintf } from '@wordpress/i18n';
import { plus } from '@wordpress/icons';

import { COLLECTION_ICON } from '../documents';
import { traitLabel } from '../documents/traits';
import useCollectionKindOf from '../hooks/useCollectionKindOf';
import AddTraitControl from './AddTraitControl';
import DocumentIcon from './DocumentIcon';
import InspectorAction from './InspectorAction';
import { RemoveValueButton } from './InspectorRow';

// Inspector panel where a collection says it is a kind of another one:
// Author is a kind of Person. Its documents then join that collection too.
// The pick uses the same trait picker as "Add trait", named by its singular
// name; the progress line names the collection the documents are joining.
export default function KindOfPanel( { collectionId } ) {
	const { collections, remaining, isResolving, isSaving, error, setKindOf } =
		useCollectionKindOf( collectionId );
	const current = collections[ 0 ] ?? null;
	// A collection the user can't read comes without its title.
	const currentTitle =
		current?.title ?? __( "A collection you can't open", 'cortext' );
	const currentName = current?.title
		? traitLabel( current.singular_name, current.title )
		: currentTitle;
	const isBusy = isResolving || isSaving;

	return (
		<PanelBody title={ __( 'Kind of', 'cortext' ) } initialOpen={ false }>
			<div className="cortext-document-inspector__tools">
				<p className="cortext-document-inspector__help">
					{ __(
						"Pick what this trait is a kind of: every Author is a Person, for example. Documents with this trait get that one too, with its properties, and can't drop it on their own. Clearing this later doesn't remove that trait from documents that already have it.",
						'cortext'
					) }
				</p>
				<div
					className={ current ? 'cortext-inspector-row' : undefined }
				>
					<div
						className={
							current ? 'cortext-inspector-row__value' : undefined
						}
					>
						<AddTraitControl
							currentIds={
								new Set(
									[ collectionId, current?.id ].filter(
										Boolean
									)
								)
							}
							help={ __(
								'Pick what this trait is a kind of.',
								'cortext'
							) }
							isSaving={ isBusy }
							// The progress line below follows the save, so the
							// search closes on the pick.
							onAdd={ ( record ) => {
								setKindOf( [ record.id ] );
							} }
							renderToggle={ ( {
								ref,
								isOpen,
								onToggle,
								disabled,
							} ) =>
								current ? (
									<Button
										ref={ ref }
										variant="tertiary"
										iconSize={ 18 }
										icon={
											current.title ? (
												<DocumentIcon
													icon={
														current.icon ||
														COLLECTION_ICON
													}
												/>
											) : undefined
										}
										onClick={ onToggle }
										aria-expanded={ isOpen }
										disabled={ disabled }
									>
										{ currentName }
									</Button>
								) : (
									<InspectorAction
										ref={ ref }
										icon={ plus }
										onClick={ onToggle }
										aria-expanded={ isOpen }
										disabled={ disabled }
									>
										{ __( 'Choose a trait', 'cortext' ) }
									</InspectorAction>
								)
							}
						/>
						{ current ? (
							<RemoveValueButton
								label={ __( 'Clear', 'cortext' ) }
								onClick={ () => setKindOf( [] ) }
								isBusy={ isBusy }
							/>
						) : null }
					</div>
				</div>
				{ isSaving && remaining > 0 ? (
					<p
						className="cortext-document-inspector__help"
						role="status"
					>
						{ sprintf(
							/* translators: 1: collection title. 2: number of documents left. */
							_n(
								'Adding documents to “%1$s”… %2$d left',
								'Adding documents to “%1$s”… %2$d left',
								remaining,
								'cortext'
							),
							currentTitle,
							remaining
						) }
					</p>
				) : null }
				{ error ? (
					<Notice
						status="error"
						isDismissible={ false }
						actions={
							remaining > 0
								? [
										{
											label: __( 'Retry', 'cortext' ),
											onClick: () =>
												setKindOf(
													collections.map(
														( { id } ) => id
													)
												),
										},
								  ]
								: []
						}
					>
						{ error.message ??
							__(
								"Couldn't set what this is a kind of.",
								'cortext'
							) }
					</Notice>
				) : null }
			</div>
		</PanelBody>
	);
}
