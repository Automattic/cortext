// Editor-chunk half of the Cortext blocks: hands each block type its edit
// component. See `./deferredEdit` for why registration and edit are split.
import { setBlockEdits } from './deferredEdit';
import bookmarkMetadata from './bookmark/block.json';
import BookmarkEdit from './bookmark/edit';
import calloutMetadata from './callout/block.json';
import CalloutEdit from './callout/edit';
import customBlockMetadata from './custom-block/block.json';
import CustomBlockEdit from './custom-block/edit';
import dataViewMetadata from './data-view/block.json';
import DataViewEdit from './data-view/edit';
import documentCoverMetadata from './document-cover/block.json';
import DocumentCoverEdit from './document-cover/edit';
import documentIconMetadata from './document-icon/block.json';
import DocumentIconEdit from './document-icon/edit';
import documentPropertiesMetadata from './document-properties/block.json';
import DocumentPropertiesEdit from './document-properties/edit';
import pageMetadata from './page/block.json';
import PageEdit from './page/edit';

// The to-do list extends core's list blocks instead of adding its own.
import './to-do-list/edit';
// The title's dateline, which some document styles show.
import './dateline';

setBlockEdits( {
	[ bookmarkMetadata.name ]: BookmarkEdit,
	[ calloutMetadata.name ]: CalloutEdit,
	[ customBlockMetadata.name ]: CustomBlockEdit,
	[ dataViewMetadata.name ]: DataViewEdit,
	[ documentCoverMetadata.name ]: DocumentCoverEdit,
	[ documentIconMetadata.name ]: DocumentIconEdit,
	[ documentPropertiesMetadata.name ]: DocumentPropertiesEdit,
	[ pageMetadata.name ]: PageEdit,
} );
