<?php
/**
 * Plugin bootstrap.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

use Cortext\Abilities\Abilities;
use Cortext\Abilities\WriteAbilities;
use Cortext\Admin\Screen;
use Cortext\Block\Bookmark;
use Cortext\Block\Callout;
use Cortext\Block\DataView;
use Cortext\Compat\IndexedDefaultMetadata;
use Cortext\Documents\KindOfBackfill;
use Cortext\Editor\BlockLossRevision;
use Cortext\Editor\DocumentCoverBlock;
use Cortext\Editor\DocumentIconBlock;
use Cortext\Editor\DocumentPropertiesBlock;
use Cortext\Editor\PropertyBindings;
use Cortext\Editor\RevisionMetaFormat;
use Cortext\Editor\RevisionThrottle;
use Cortext\Fields\PropertyText;
use Cortext\Fields\UniqueIdField;
use Cortext\FieldValues\FieldValueIndex;
use Cortext\Frontend\AdminBar;
use Cortext\Frontend\Assets;
use Cortext\Frontend\DesktopDocumentLinks;
use Cortext\Frontend\MentionRenderer;
use Cortext\Frontend\PropertyRenderer;
use Cortext\Frontend\Template;
use Cortext\Frontend\ToDoListRenderer;
use Cortext\Media\CortextMedia;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentLastEditor;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\DocumentWriteGuard;
use Cortext\PostType\Field;
use Cortext\PostType\Template as TemplatePostType;
use Cortext\PostType\TrashCascade;
use Cortext\Rest\BacklinksController;
use Cortext\Rest\CollectionsController;
use Cortext\Rest\CsvController;
use Cortext\Rest\DocumentLocatorController;
use Cortext\Rest\DocumentsController;
use Cortext\Rest\ExperimentsController;
use Cortext\Rest\FavoritesController;
use Cortext\Rest\FieldsController;
use Cortext\Rest\GitHubController;
use Cortext\Rest\ImportsController;
use Cortext\Rest\LinearController;
use Cortext\Rest\NotionController;
use Cortext\Rest\NotionExportController;
use Cortext\Rest\PeopleController;
use Cortext\Rest\PostLocksController;
use Cortext\Rest\RecentsController;
use Cortext\Rest\RestoreRevisionController;
use Cortext\Rest\RowsController;
use Cortext\Rest\SampleContentController;
use Cortext\Rest\PaletteController;
use Cortext\Rest\SidebarTreePreferencesController;
use Cortext\Rest\SourcesController;
use Cortext\Rest\TemplatesController;
use Cortext\Rest\TourController;
use Cortext\Rest\TraitsController;
use Cortext\Rest\UsageStatsController;
use Cortext\Rest\WordPressSitesController;
use Cortext\Rest\WorkspaceHomeController;
use Cortext\Sources\CsvFile;
use Cortext\Sources\Feed;
use Cortext\Sources\GitHubIssues;
use Cortext\Sources\LinearIssues;
use Cortext\Sources\PostTypeSource;
use Cortext\Sources\PostTypeSync;
use Cortext\Sources\Sources;
use Cortext\Sources\WordPressSite;
use Cortext\Taxonomy\MentionTaxonomy;
use Cortext\Taxonomy\TraitTaxonomy;
use Cortext\Theming\Preferences;
use Cortext\Theming\SiteAppearance;

final class Plugin {

	private static ?Plugin $instance = null;

	public static function instance(): self {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	public function boot(): void {

		( new IndexedDefaultMetadata() )->register();
		( new Screen() )->register();
		( new Document() )->register();
		( new DocumentIdentity() )->register();
		( new DocumentLastEditor() )->register();
		( new TraitTaxonomy() )->register();
		( new UniqueIdField() )->register();
		( new MentionTaxonomy() )->register();
		( new Field() )->register();
		( new TemplatePostType() )->register();
		( new FieldValueIndex() )->register();

		( new DocumentWriteGuard() )->register();
		( new DocumentFreeze() )->register();
		( new DocumentPlacement() )->register();
		( new KindOfBackfill() )->register();
		( new Migrations() )->register();

		$archive_cascade = new ArchiveCascade();
		$archive_cascade->register();

		// Single instance owns every trash cascade hook and also answers
		// `descendants_for_root` for the REST endpoints.
		$trash_cascade = new TrashCascade();
		$trash_cascade->register();

		( new RevisionMetaFormat() )->register();
		( new RevisionThrottle() )->register();
		( new BlockLossRevision() )->register();
		( new DocumentIconBlock() )->register();
		( new DocumentCoverBlock() )->register();
		$property_text = new PropertyText();
		( new DocumentPropertiesBlock( $property_text ) )->register();
		( new PropertyBindings( $property_text ) )->register();
		( new FavoritesController() )->register();
		( new FieldsController() )->register();
		( new ImportsController() )->register();
		( new BacklinksController() )->register();
		( new PeopleController() )->register();
		( new CollectionsController() )->register();
		( new DocumentLocatorController() )->register();
		( new DocumentsController( null, $trash_cascade, $archive_cascade ) )->register();
		( new RestoreRevisionController() )->register();
		( new ExperimentsController() )->register();
		( new PostLocksController() )->register();
		( new RecentsController() )->register();
		( new RowsController() )->register();
		( new SampleContentController() )->register();
		( new SourcesController() )->register();
		( new GitHubController() )->register();
		( new LinearController() )->register();
		( new CsvController() )->register();
		( new WordPressSitesController() )->register();
		( new SidebarTreePreferencesController() )->register();
		( new PaletteController() )->register();
		( new TemplatesController() )->register();
		( new TourController() )->register();
		( new UsageStatsController() )->register();
		( new TraitsController() )->register();
		( new WorkspaceHomeController() )->register();
		( new NotionController() )->register();
		( new NotionExportController() )->register();
		( new Sources() )->register();
		add_filter( 'cortext_sources', array( GitHubIssues::class, 'register' ) );
		add_filter( 'cortext_sources', array( LinearIssues::class, 'register' ) );
		add_filter( 'cortext_sources', array( PostTypeSource::class, 'register' ) );
		add_filter( 'cortext_sources', array( CsvFile::class, 'register' ) );
		add_filter( 'cortext_sources', array( Feed::class, 'register' ) );
		add_filter( 'cortext_sources', array( WordPressSite::class, 'register' ) );
		( new PostTypeSync() )->register();
		( new AdminBar() )->register();
		( new MentionRenderer() )->register();
		( new PropertyRenderer( $property_text ) )->register();
		( new ToDoListRenderer() )->register();
		( new Template() )->register();
		( new DesktopDocumentLinks() )->register();
		( new Assets() )->register();
		( new Bookmark() )->register();
		( new DataView() )->register();
		( new Callout() )->register();
		( new CortextMedia() )->register();
		( new Preferences() )->register();
		( new SiteAppearance() )->register();
		( new Abilities() )->register();
		( new WriteAbilities() )->register();
	}

	private function __construct() {}
}
