import DocumentIconView, { parseDocumentIcon } from '../DocumentIconView';

// A related document's icon on its chip, or the page for one without its own.
// Reads a relation's reference or a whole row. Screen readers skip it: the
// title follows.
export default function RelationIcon( { refRecord } ) {
	const icon = refRecord?.icon ?? refRecord?.meta?.cortext_document_icon;
	return (
		<span className="cortext-relation-icon" aria-hidden="true">
			{ parseDocumentIcon( icon ) ? (
				<DocumentIconView
					icon={ icon }
					imageUrl={ refRecord.icon_url }
				/>
			) : (
				<span className="cortext-relation-icon__page" />
			) }
		</span>
	);
}
