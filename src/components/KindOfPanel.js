import { Button, Dropdown, Notice, PanelBody } from '@wordpress/components';
import { __, _n, sprintf } from '@wordpress/i18n';

import CollectionPicker from '../blocks/data-view/CollectionPicker';
import { traitLabel } from '../documents/traits';
import useCollectionKindOf from '../hooks/useCollectionKindOf';

// Inspector panel where a collection says it is a kind of another one:
// Author is a kind of Person. Its documents then join that collection too.
// The pick is named as a trait, by its singular name; the progress line names
// the collection the documents are joining.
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
						"Pick what this collection is a kind of: Author is a kind of Person, for example. Its documents join that collection too and get its properties, and they can't drop it on their own. Clearing this later leaves them there.",
						'cortext'
					) }
				</p>
				<div className="cortext-document-inspector__control-row">
					<Dropdown
						contentClassName="cortext-data-view-toolbar-popover"
						popoverProps={ { placement: 'left-start' } }
						renderToggle={ ( { isOpen, onToggle } ) => (
							<Button
								variant="secondary"
								onClick={ onToggle }
								aria-expanded={ isOpen }
								disabled={ isBusy }
								__next40pxDefaultSize
							>
								{ current
									? currentName
									: __( 'Choose a collection', 'cortext' ) }
							</Button>
						) }
						renderContent={ ( { onClose } ) => (
							<div className="cortext-data-view-toolbar-popover__content">
								<CollectionPicker
									selectedId={ current?.id }
									excludeId={ collectionId }
									showSingularName
									onSelect={ ( id ) => {
										setKindOf( [ id ] );
										onClose();
									} }
								/>
							</div>
						) }
					/>
					{ current ? (
						<Button
							variant="tertiary"
							onClick={ () => setKindOf( [] ) }
							disabled={ isBusy }
							__next40pxDefaultSize
						>
							{ __( 'Clear', 'cortext' ) }
						</Button>
					) : null }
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
											label: __( 'Try again', 'cortext' ),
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
