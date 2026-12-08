<?php
/**
 * Registers the abilities that change Cortext documents.
 *
 * Each one runs the REST route the app uses for the same change, so the
 * route's permission checks, read-only rules and property validation apply
 * unchanged. Each one takes a single document (archive and Trash bring its
 * subpages along, and publishing the collections it shows, as they do in
 * the app), and none deletes permanently.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Abilities;

use Cortext\Block\DataView;
use Cortext\Documents;
use Cortext\Editor\DocumentCoverBlock;
use Cortext\Editor\DocumentIconBlock;
use Cortext\Fields\FieldTypeRegistry;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentWriteGuard;
use Cortext\Rest\FieldsController;
use Cortext\Runtime\Features;
use WP_Error;
use WP_Post;

defined( 'ABSPATH' ) || exit;

final class WriteAbilities {

	private const DOCUMENTS_ROUTE = '/wp/v2/crtxt_documents';

	/** Each run adds a new document. */
	private const CREATES = array(
		'annotations'  => array(
			'readonly'    => false,
			'destructive' => false,
			'idempotent'  => false,
		),
		'show_in_rest' => true,
	);

	/** Running it again with the same input changes nothing more. */
	private const CHANGES = array(
		'annotations'  => array(
			'readonly'    => false,
			'destructive' => false,
			'idempotent'  => true,
		),
		'show_in_rest' => true,
	);

	/** Takes the document and its subpages out of the workspace. */
	private const REMOVES = array(
		'annotations'  => array(
			'readonly'    => false,
			'destructive' => true,
			'idempotent'  => true,
		),
		'show_in_rest' => true,
	);

	public function register(): void {
		add_action( 'wp_abilities_api_init', array( $this, 'register_abilities' ) );
	}

	public function register_abilities(): void {
		$id         = array(
			'type'        => 'integer',
			'minimum'     => 1,
			'description' => __( 'ID of the document.', 'cortext' ),
		);
		$content    = array(
			'type'        => 'string',
			'description' => __( 'Content as block markup.', 'cortext' ),
		);
		$properties = array(
			'type'        => 'object',
			'description' => __( 'Property values keyed by property key (field-<id>), as listed by cortext/list-collections for each collection the document is in and the ones those are a kind of. A place also takes its coordinates as "lat,lon" under the coords_key cortext/list-collections gives it; changing the place without them clears the old ones.', 'cortext' ),
		);
		$parent     = array(
			'type'        => 'integer',
			'minimum'     => 0,
			'description' => __( 'ID of the document to put it under, or 0 for the top level.', 'cortext' ),
		);
		$by_id      = static fn( array $extra = array(), array $required = array( 'id' ) ): array => array(
			'type'                 => 'object',
			'properties'           => array( 'id' => $id ) + $extra,
			'required'             => $required,
			'additionalProperties' => false,
		);
		$ids_output = static fn( string $key ): array => array(
			'type'       => 'object',
			'properties' => array(
				$key => array(
					'type'  => 'array',
					'items' => array( 'type' => 'integer' ),
				),
			),
		);
		$document   = array(
			'type'       => 'object',
			'properties' => array(
				'id'     => array( 'type' => 'integer' ),
				'title'  => array( 'type' => 'string' ),
				'path'   => array( 'type' => 'string' ),
				'parent' => array( 'type' => 'integer' ),
			),
		);

		$this->add(
			'cortext/create-page',
			__( 'Create document', 'cortext' ),
			__( 'Creates a document, at the top level or under another document.', 'cortext' ),
			array(
				'type'                 => 'object',
				'properties'           => array(
					'title'   => array( 'type' => 'string' ),
					'content' => $content,
					'parent'  => $parent,
				),
				'additionalProperties' => false,
				'default'              => array(),
			),
			$document,
			'create_page',
			'can_create',
			self::CREATES
		);

		$this->add(
			'cortext/create-collection',
			__( 'Create collection', 'cortext' ),
			__( 'Creates an empty collection, at the top level or under another document. Its documents are added with cortext/create-row.', 'cortext' ),
			array(
				'type'                 => 'object',
				'properties'           => array(
					'title'  => array( 'type' => 'string' ),
					'parent' => $parent,
				),
				'additionalProperties' => false,
				'default'              => array(),
			),
			$document,
			'create_collection',
			'can_create',
			self::CREATES
		);

		$this->add(
			'cortext/create-row',
			__( 'Add a document to a collection', 'cortext' ),
			__( 'Creates a document in a collection, with optional property values.', 'cortext' ),
			array(
				'type'                 => 'object',
				'properties'           => array(
					'collection' => array(
						'type'        => 'integer',
						'minimum'     => 1,
						'description' => __( 'ID of the collection.', 'cortext' ),
					),
					'title'      => array( 'type' => 'string' ),
					'properties' => $properties,
				),
				'required'             => array( 'collection' ),
				'additionalProperties' => false,
			),
			$document,
			'create_row',
			'can_create_row',
			self::CREATES
		);

		$this->add(
			'cortext/update-document',
			__( 'Change document properties', 'cortext' ),
			__( 'Changes the property values of a document in a collection. Properties left out keep their values.', 'cortext' ),
			$by_id( array( 'properties' => $properties ), array( 'id', 'properties' ) ),
			$document,
			'update_document',
			'can_edit',
			self::CHANGES
		);

		$this->add(
			'cortext/rename-document',
			__( 'Rename document', 'cortext' ),
			__( 'Changes the title of a document.', 'cortext' ),
			$by_id( array( 'title' => array( 'type' => 'string' ) ), array( 'id', 'title' ) ),
			$document,
			'rename_document',
			'can_edit',
			self::CHANGES
		);

		$this->add(
			'cortext/move-document',
			__( 'Move document', 'cortext' ),
			__( 'Puts a document under another document, or at the top level. The documents inside it move with it.', 'cortext' ),
			$by_id( array( 'parent' => $parent ), array( 'id', 'parent' ) ),
			$document,
			'move_document',
			'can_edit',
			self::CHANGES
		);

		$this->add(
			'cortext/archive-document',
			__( 'Archive document', 'cortext' ),
			__( 'Archives a document and the documents inside it. Archived documents keep their content but can\'t be edited until they are unarchived.', 'cortext' ),
			$by_id(),
			$ids_output( 'archived' ),
			'archive_document',
			'can_archive',
			self::CHANGES
		);

		$restored = array(
			'type'       => 'object',
			'properties' => array(
				'restored'  => array(
					'type'  => 'array',
					'items' => array( 'type' => 'integer' ),
				),
				'published' => array(
					'type'        => 'array',
					'items'       => array( 'type' => 'integer' ),
					'description' => __( 'Documents that are public again.', 'cortext' ),
				),
				'status'    => array(
					'type'        => 'string',
					'description' => __( 'Status the document went back to.', 'cortext' ),
				),
			),
		);

		$this->add(
			'cortext/unarchive-document',
			__( 'Unarchive document', 'cortext' ),
			__( 'Brings an archived document and the documents inside it back.', 'cortext' ),
			$by_id(),
			$restored,
			'unarchive_document',
			'can_unarchive',
			self::CHANGES
		);

		$this->add(
			'cortext/trash-document',
			__( 'Move document to Trash', 'cortext' ),
			__( 'Moves a document and the documents inside it to Trash, where they can be restored from. It never deletes permanently.', 'cortext' ),
			$by_id(),
			$ids_output( 'trashed' ),
			'trash_document',
			'can_trash',
			self::REMOVES
		);

		$this->add(
			'cortext/restore-document',
			__( 'Restore document from Trash', 'cortext' ),
			__( 'Brings a document in Trash back with the status it had, along with the documents moved to Trash with it.', 'cortext' ),
			$by_id(),
			$restored,
			'restore_document',
			'can_trash',
			self::CHANGES
		);

		$this->add(
			'cortext/duplicate-document',
			__( 'Duplicate document', 'cortext' ),
			__( 'Makes a copy of a document next to it. A collection is copied with its properties but without the documents in it.', 'cortext' ),
			$by_id(),
			array(
				'type'       => 'object',
				'properties' => $document['properties'] + array(
					'skipped_fields' => array(
						'type'        => 'array',
						'description' => __( 'Properties that couldn\'t be copied to a new collection.', 'cortext' ),
					),
				),
			),
			'duplicate_document',
			'can_duplicate',
			self::CREATES
		);

		$locked_document = array(
			'type'       => 'object',
			'properties' => $document['properties'] + array(
				'locked' => array( 'type' => 'boolean' ),
			),
		);

		$this->add(
			'cortext/lock-document',
			__( 'Lock document', 'cortext' ),
			__( 'Locks a document so its content and properties can\'t be changed until it is unlocked. It can still be moved, archived or moved to Trash.', 'cortext' ),
			$by_id(),
			$locked_document,
			'lock_document',
			'can_edit',
			self::CHANGES
		);

		$this->add(
			'cortext/unlock-document',
			__( 'Unlock document', 'cortext' ),
			__( 'Unlocks a locked document so it can be edited again.', 'cortext' ),
			$by_id(),
			$locked_document,
			'unlock_document',
			'can_edit',
			self::CHANGES
		);

		$favorites = array(
			'type'       => 'object',
			'properties' => array(
				'favorites' => array(
					'type'        => 'array',
					'items'       => array( 'type' => 'object' ),
					'description' => __( 'The user\'s favorites, in order.', 'cortext' ),
				),
			),
		);

		$this->add(
			'cortext/favorite-document',
			__( 'Add to favorites', 'cortext' ),
			__( 'Adds a document to the end of the current user\'s favorites.', 'cortext' ),
			$by_id(),
			$favorites,
			'favorite_document',
			'can_use_favorites',
			self::CHANGES
		);

		$this->add(
			'cortext/unfavorite-document',
			__( 'Remove from favorites', 'cortext' ),
			__( 'Removes a document from the current user\'s favorites.', 'cortext' ),
			$by_id(),
			$favorites,
			'unfavorite_document',
			'can_use_favorites',
			self::CHANGES
		);

		$published_document = array(
			'type'       => 'object',
			'properties' => $document['properties'] + array(
				'status' => array(
					'type'        => 'string',
					'description' => __( 'Status of the document: "publish" when it is public, "private" when it isn\'t.', 'cortext' ),
				),
				'link'   => array(
					'type'        => 'string',
					'description' => __( 'Address of the document on the site.', 'cortext' ),
				),
			),
		);

		$this->add(
			'cortext/publish-document',
			__( 'Publish document', 'cortext' ),
			__( 'Makes a document public on the site. The collections it shows are published with it, and it isn\'t published if one of them is archived or can\'t be published.', 'cortext' ),
			$by_id(),
			array(
				'type'       => 'object',
				'properties' => $published_document['properties'] + array(
					'collections' => array(
						'type'        => 'array',
						'items'       => array( 'type' => 'integer' ),
						'description' => __( 'Collections the document shows that were published with it.', 'cortext' ),
					),
				),
			),
			'publish_document',
			'can_publish',
			self::CHANGES
		);

		$this->add(
			'cortext/unpublish-document',
			__( 'Unpublish document', 'cortext' ),
			__( 'Makes a public document private again. The collections it shows stay public.', 'cortext' ),
			$by_id(),
			$published_document,
			'unpublish_document',
			'can_unpublish',
			self::CHANGES
		);

		$this->add(
			'cortext/set-document-icon',
			__( 'Change document icon', 'cortext' ),
			__( 'Changes or removes the icon shown next to a document\'s title.', 'cortext' ),
			$by_id(
				array(
					'icon' => array(
						'type'        => array( 'object', 'null' ),
						'description' => __( 'The icon, or null to remove it. An emoji: {"type":"emoji","value":"📘"}. A WordPress icon, by its name in @wordpress/icons, with an optional color (gray, brown, orange, yellow, green, blue, purple, pink or red): {"type":"wp","name":"home","color":"blue"}. An image from the media library: {"type":"image","id":123}.', 'cortext' ),
					),
				),
				array( 'id', 'icon' )
			),
			array(
				'type'       => 'object',
				'properties' => $document['properties'] + array(
					'icon' => array(
						'type'        => 'string',
						'description' => __( 'The icon as the document stores it, as JSON. Left out when it has none.', 'cortext' ),
					),
				),
			),
			'set_document_icon',
			'can_edit',
			self::CHANGES
		);

		$this->add(
			'cortext/set-document-cover',
			__( 'Change document cover', 'cortext' ),
			__( 'Changes or removes the cover image at the top of a document.', 'cortext' ),
			$by_id(
				array(
					'cover' => array(
						'type'        => array( 'integer', 'null' ),
						'minimum'     => 0,
						'description' => __( 'ID of an image in the media library, or 0 or null to remove the cover.', 'cortext' ),
					),
				),
				array( 'id', 'cover' )
			),
			array(
				'type'       => 'object',
				'properties' => $document['properties'] + array(
					'cover' => array( 'type' => 'integer' ),
				),
			),
			'set_document_cover',
			'can_edit',
			self::CHANGES
		);

		$this->add(
			'cortext/add-property',
			__( 'Add a property to a collection', 'cortext' ),
			__( 'Adds a property to a collection, after its other properties. Every document in the collection gets it. A relation, rollup or formula also needs the settings for its type.', 'cortext' ),
			array(
				'type'                 => 'object',
				'properties'           => array(
					'collection'               => array(
						'type'        => 'integer',
						'minimum'     => 1,
						'description' => __( 'ID of the collection.', 'cortext' ),
					),
					'name'                     => array( 'type' => 'string' ),
					'type'                     => array(
						'type' => 'string',
						'enum' => FieldTypeRegistry::types(),
					),
					'options'                  => array(
						'type'        => 'array',
						'description' => __( 'Choices of a select or multiselect, in order.', 'cortext' ),
						'items'       => array(
							'type'       => 'object',
							'properties' => array(
								'value' => array( 'type' => 'string' ),
								'label' => array( 'type' => 'string' ),
								'color' => array( 'type' => 'string' ),
								'group' => array(
									'type'        => 'string',
									'description' => __( 'Status group of the choice: todo, in_progress or done.', 'cortext' ),
								),
								'icon'  => array( 'type' => 'string' ),
							),
						),
					),
					'status_groups'            => array(
						'type'        => 'boolean',
						'description' => __( 'Makes a select a Status, whose choices sit in the To do, In progress and Done groups.', 'cortext' ),
					),
					'id_prefix'                => array(
						'type'        => 'string',
						'description' => __( 'For an ID: text shown before the number, like TASK in TASK-42.', 'cortext' ),
					),
					'person_single'            => array(
						'type'        => 'boolean',
						'description' => __( 'For a person: whether it holds only one person. Defaults to false.', 'cortext' ),
					),
					'related_collection_id'    => array(
						'type'        => 'integer',
						'description' => __( 'For a relation: ID of the collection it links to.', 'cortext' ),
					),
					'relation_multiple'        => array(
						'type'        => 'boolean',
						'description' => __( 'For a relation: whether it can link more than one document. Defaults to true.', 'cortext' ),
					),
					'reverse_title'            => array(
						'type'        => 'string',
						'description' => __( 'For a relation: name of the property added to the related collection, pointing back.', 'cortext' ),
					),
					'reverse_multiple'         => array(
						'type'        => 'boolean',
						'description' => __( 'For a relation: whether the property pointing back can link more than one document. Defaults to true.', 'cortext' ),
					),
					'rollup_relation_field_id' => array(
						'type'        => 'integer',
						'description' => __( 'For a rollup: ID of the relation property it reads through.', 'cortext' ),
					),
					'rollup_target_field_id'   => array(
						'type'        => 'integer',
						'description' => __( 'For a rollup: ID of the property of the related documents it calculates over. Leave it out to count the related documents.', 'cortext' ),
					),
					'rollup_aggregator'        => array(
						'type'        => 'string',
						'enum'        => FieldsController::ROLLUP_AGGREGATORS,
						'description' => __( 'For a rollup: what it calculates over the related documents.', 'cortext' ),
					),
					'expression'               => array(
						'type'        => 'string',
						'description' => __( 'For a formula: the expression it calculates.', 'cortext' ),
					),
				),
				'required'             => array( 'collection', 'name', 'type' ),
				'additionalProperties' => false,
			),
			array(
				'type'       => 'object',
				'properties' => array(
					'id'   => array( 'type' => 'integer' ),
					'key'  => array(
						'type'        => 'string',
						'description' => __( 'Key of the property in document property values.', 'cortext' ),
					),
					'name' => array( 'type' => 'string' ),
					'type' => array( 'type' => 'string' ),
				),
			),
			'add_property',
			'can_edit_collection',
			self::CREATES
		);
	}

	/**
	 * Same gate as creating a document through REST.
	 */
	public function can_create(): bool {
		return current_user_can( 'edit_posts' );
	}

	/**
	 * Adding a row changes its collection, so the user has to be able to
	 * edit the collection too.
	 *
	 * @param array<string,mixed> $input Ability input.
	 */
	public function can_create_row( array $input ): bool {
		return $this->can_create() && current_user_can( 'edit_post', (int) $input['collection'] );
	}

	/**
	 * Same gate as updating a document through REST.
	 *
	 * @param array<string,mixed> $input Ability input.
	 */
	public function can_edit( array $input ): bool {
		return current_user_can( 'edit_post', (int) $input['id'] );
	}

	/**
	 * Same gate as the archive route: every document archived with it has
	 * to be editable.
	 *
	 * @param array<string,mixed> $input Ability input.
	 */
	public function can_archive( array $input ): bool {
		return ( new ArchiveCascade() )->current_user_can_archive( (int) $input['id'] );
	}

	/**
	 * Same gate as the unarchive route.
	 *
	 * @param array<string,mixed> $input Ability input.
	 */
	public function can_unarchive( array $input ): bool {
		return ( new ArchiveCascade() )->current_user_can_unarchive( (int) $input['id'] );
	}

	/**
	 * Same gate as moving a document to Trash through REST, and as the
	 * restore route.
	 *
	 * @param array<string,mixed> $input Ability input.
	 */
	public function can_trash( array $input ): bool {
		return current_user_can( 'delete_post', (int) $input['id'] );
	}

	/**
	 * Same gate as the duplicate route.
	 *
	 * @param array<string,mixed> $input Ability input.
	 */
	public function can_duplicate( array $input ): bool {
		return current_user_can( 'edit_posts' ) && current_user_can( 'edit_post', (int) $input['id'] );
	}

	/**
	 * Same gate as the favorites route. Which documents can be favorited is
	 * checked by the route itself.
	 */
	public function can_use_favorites(): bool {
		return current_user_can( 'edit_posts' );
	}

	/**
	 * Same gate as the fields route. Archived, trashed and locked
	 * collections are refused by the route itself.
	 *
	 * @param array<string,mixed> $input Ability input.
	 */
	public function can_edit_collection( array $input ): bool {
		return current_user_can( 'edit_post', (int) $input['collection'] );
	}

	/**
	 * Same gate as changing a document's status through REST: core asks for
	 * the post type's publish capability to make a post public. Where the
	 * public web features are off, as on desktop, nothing can be published.
	 *
	 * @param array<string,mixed> $input Ability input.
	 */
	public function can_publish( array $input ): bool {
		return ( new Features() )->public_web_affordances_enabled() && $this->can_unpublish( $input );
	}

	/**
	 * Core asks for the same publish capability to make a post private
	 * again. Unlike publishing, this works without the public web features,
	 * so documents published before they were turned off, as on desktop,
	 * can still be unpublished.
	 *
	 * @param array<string,mixed> $input Ability input.
	 */
	public function can_unpublish( array $input ): bool {
		return $this->can_edit( $input )
			&& current_user_can( get_post_type_object( Document::POST_TYPE )->cap->publish_posts );
	}

	/**
	 * Creates a page.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function create_page( array $input ) {
		return $this->create_in_tree( $input );
	}

	/**
	 * Creates a collection the way the sidebar does: the documents route
	 * makes it a collection and gives it its own view.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function create_collection( array $input ) {
		return $this->create_in_tree( $input, array( 'cortext_collection' => true ) );
	}

	/**
	 * Creates a page or collection in the tree. Untitled ones start as
	 * drafts, like the ones made in the sidebar, so their address follows
	 * the title they get later.
	 *
	 * @param array<string,mixed> $input  Ability input.
	 * @param array<string,mixed> $params Extra body params.
	 * @return array<string,mixed>|WP_Error
	 */
	private function create_in_tree( array $input, array $params = array() ) {
		$invalid = $this->invalid_parent( (int) ( $input['parent'] ?? 0 ) );
		if ( null !== $invalid ) {
			return $invalid;
		}

		$params['status'] = '' === trim( (string) ( $input['title'] ?? '' ) ) ? 'draft' : 'private';

		return $this->save( self::DOCUMENTS_ROUTE, $params + $input );
	}

	/**
	 * Creates the row the way the collection table does.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function create_row( array $input ) {
		$collection_id = (int) $input['collection'];
		if ( ! Document::is_collection( $collection_id ) || ! self::is_active( $collection_id ) ) {
			return new WP_Error(
				'cortext_collection_not_found',
				__( 'Collection not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		$params = array(
			'status'        => 'private',
			'title'         => $input['title'] ?? '',
			'cortext_trait' => $collection_id,
		);
		if ( ! empty( $input['properties'] ) ) {
			$invalid = $this->invalid_properties( $input['properties'], Document::collections_for_new_row( $collection_id ) );
			if ( null !== $invalid ) {
				return $invalid;
			}
			$params['meta'] = $input['properties'];
		}

		return $this->save( self::DOCUMENTS_ROUTE, $params );
	}

	/**
	 * Sends only the given property values, so the ones left out stay as
	 * they are. Content isn't accepted: replacing it would drop the header
	 * blocks and a collection's own view.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function update_document( array $input ) {
		$post    = get_post( (int) $input['id'] );
		$invalid = $this->invalid_properties(
			$input['properties'],
			$post instanceof WP_Post ? ( new Documents() )->find_visible_traits_for_document( $post ) : array()
		);
		if ( null !== $invalid ) {
			return $invalid;
		}

		return $this->save( $this->document_route( $input ), array( 'meta' => $input['properties'] ) );
	}

	/**
	 * Naming a draft makes it private, like a rename in the app, so its
	 * address follows the new title.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function rename_document( array $input ) {
		$params = array( 'title' => $input['title'] );
		if ( 'draft' === get_post_status( (int) $input['id'] ) ) {
			$params['status'] = 'private';
		}

		return $this->save( $this->document_route( $input ), $params );
	}

	/**
	 * Sends only the parent and order, so a locked document can still be
	 * moved. A document moved to another branch goes last in it.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function move_document( array $input ) {
		$id        = (int) $input['id'];
		$parent_id = (int) $input['parent'];

		$invalid = $this->invalid_parent( $parent_id );
		if ( null !== $invalid ) {
			return $invalid;
		}

		// Core moves a document that would end up under itself to the top
		// level without saying so, so the request is refused here instead.
		// The top level has no ancestors to check, and asking core for
		// them would read the global post's.
		if ( $parent_id > 0 && ( $parent_id === $id || in_array( $id, get_post_ancestors( $parent_id ), true ) ) ) {
			return new WP_Error(
				'cortext_invalid_parent',
				__( 'Couldn\'t move the document: it can\'t go inside itself or a document inside it.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$params = array( 'parent' => $parent_id );
		if ( (int) get_post_field( 'post_parent', $id ) !== $parent_id ) {
			$params['menu_order'] = $this->last_menu_order( $parent_id ) + 1;
		}

		return $this->save( $this->document_route( $input ), $params );
	}

	/**
	 * Highest sort order among the documents under a parent.
	 *
	 * @param int $parent_id Parent ID, 0 for the top level.
	 */
	private function last_menu_order( int $parent_id ): int {
		global $wpdb;

		// A single MAX() instead of loading every document at the top level.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery
		return (int) $wpdb->get_var(
			$wpdb->prepare(
				"SELECT MAX(menu_order) FROM {$wpdb->posts} WHERE post_parent = %d AND post_type = %s",
				$parent_id,
				Document::POST_TYPE
			)
		);
	}

	/**
	 * Runs the archive route.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array{archived: int[]}|WP_Error
	 */
	public function archive_document( array $input ) {
		$result = Abilities::dispatch( 'POST', "/cortext/v1/documents/{$input['id']}/archive" );

		return is_wp_error( $result ) ? $result : array( 'archived' => $result['archived'] );
	}

	/**
	 * Runs the unarchive route.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array{restored: int[], published: int[], status: string}|WP_Error
	 */
	public function unarchive_document( array $input ) {
		return $this->bring_back( 'unarchive', (int) $input['id'] );
	}

	/**
	 * Runs the restore route.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array{restored: int[], published: int[], status: string}|WP_Error
	 */
	public function restore_document( array $input ) {
		return $this->bring_back( 'restore', (int) $input['id'] );
	}

	/**
	 * Runs the unarchive or restore route and reports what came back.
	 *
	 * @param string $action Route action, unarchive or restore.
	 * @param int    $id     Document ID.
	 * @return array{restored: int[], published: int[], status: string}|WP_Error
	 */
	private function bring_back( string $action, int $id ) {
		$result = Abilities::dispatch( 'POST', "/cortext/v1/documents/{$id}/{$action}" );
		if ( is_wp_error( $result ) ) {
			return $result;
		}

		return array(
			'restored'  => $result['restored'],
			'published' => $result['published'],
			'status'    => (string) get_post_status( $id ),
		);
	}

	/**
	 * Deletes without `force`, which moves the document to Trash.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array{trashed: int[]}|WP_Error
	 */
	public function trash_document( array $input ) {
		$result = Abilities::dispatch( 'DELETE', $this->document_route( $input ) );
		if ( is_wp_error( $result ) ) {
			return $result;
		}

		return array( 'trashed' => array_merge( array( (int) $result['id'] ), $result['cascade_deleted'] ?? array() ) );
	}

	/**
	 * Runs the duplicate route and answers with the copy.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function duplicate_document( array $input ) {
		$result = Abilities::dispatch( 'POST', "/cortext/v1/documents/{$input['id']}/duplicate" );
		if ( is_wp_error( $result ) ) {
			return $result;
		}

		$copy = ( new Documents() )->format_document( get_post( (int) $result['id'] ) ) ?? array( 'id' => (int) $result['id'] );

		return $copy + array( 'skipped_fields' => $result['skipped_fields'] ?? array() );
	}

	/**
	 * Runs the freeze route.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function lock_document( array $input ) {
		return $this->set_locked( (int) $input['id'], true );
	}

	/**
	 * Runs the unfreeze route.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function unlock_document( array $input ) {
		return $this->set_locked( (int) $input['id'], false );
	}

	/**
	 * Adds the document to the user's favorites.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array{favorites: array<int,mixed>}|WP_Error
	 */
	public function favorite_document( array $input ) {
		return $this->set_favorite( (int) $input['id'], true );
	}

	/**
	 * Removes the document from the user's favorites.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array{favorites: array<int,mixed>}|WP_Error
	 */
	public function unfavorite_document( array $input ) {
		return $this->set_favorite( (int) $input['id'], false );
	}

	/**
	 * Runs the fields route the app adds properties with. The route also
	 * turns a page into a collection, so the document has to be one already.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function add_property( array $input ) {
		$collection_id = (int) $input['collection'];
		if ( ! Document::is_collection( $collection_id ) ) {
			return new WP_Error(
				'cortext_collection_not_found',
				__( 'Collection not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		$params = array( 'title' => $input['name'] ) + array_diff_key( $input, array_flip( array( 'collection', 'name' ) ) );
		$result = Abilities::dispatch( 'POST', "/cortext/v1/collections/{$collection_id}/fields", $params );
		if ( is_wp_error( $result ) ) {
			return $result;
		}

		return array(
			'id'   => (int) $result['id'],
			'key'  => "field-{$result['id']}",
			'name' => $result['title'],
			'type' => $result['type'],
		);
	}

	/**
	 * Saves the icon meta through the documents route, which runs it through
	 * `DocumentIdentity::sanitize`. The sanitizer turns an icon it doesn't
	 * know into no icon, so one it refuses fails here instead of removing the
	 * current one.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function set_document_icon( array $input ) {
		$icon  = $input['icon'] ?? null;
		$value = '';
		if ( null !== $icon ) {
			$value = DocumentIdentity::sanitize( (string) wp_json_encode( $icon, JSON_UNESCAPED_UNICODE ) );
			if ( '' === $value ) {
				return new WP_Error(
					'cortext_invalid_icon',
					__( 'Couldn\'t change the icon: it has to be an emoji, a WordPress icon or an image.', 'cortext' ),
					array( 'status' => 400 )
				);
			}
			$invalid = 'image' === $icon['type'] ? $this->invalid_image( (int) $icon['id'] ) : null;
			if ( null !== $invalid ) {
				return $invalid;
			}
		}

		return $this->save_identity(
			$input,
			array( 'meta' => array( DocumentIdentity::META_KEY => $value ) ),
			DocumentIconBlock::BLOCK_NAME,
			'' !== $value
		);
	}

	/**
	 * Saves the featured image through the documents route.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function set_document_cover( array $input ) {
		$cover = (int) ( $input['cover'] ?? 0 );
		if ( $cover > 0 ) {
			$invalid = $this->invalid_image( $cover );
			if ( null !== $invalid ) {
				return $invalid;
			}
		}

		$result = $this->save_identity( $input, array( 'featured_media' => $cover ), DocumentCoverBlock::BLOCK_NAME, $cover > 0 );

		return is_wp_error( $result ) ? $result : $result + array( 'cover' => $cover );
	}

	/**
	 * Saves an icon or cover change along with the content block that shows
	 * it, added or taken out the way the editor does, so the document reads
	 * the same before anyone opens it in the editor. When the block changes,
	 * the whole content is saved again through the documents route as the
	 * calling user, so kses filters it as it would an editor save.
	 *
	 * @param array<string,mixed> $input      Ability input.
	 * @param array<string,mixed> $params     Body params with the change.
	 * @param string              $block_name Block that shows the icon or cover.
	 * @param bool                $shown      Whether the document ends up with it.
	 * @return array<string,mixed>|WP_Error
	 */
	private function save_identity( array $input, array $params, string $block_name, bool $shown ) {
		$content = (string) get_post_field( 'post_content', (int) $input['id'] );
		if ( ! $shown ) {
			$next = DocumentIdentity::without_identity_block( $content, $block_name );
		} else {
			$is_icon = DocumentIconBlock::BLOCK_NAME === $block_name;
			$next    = DocumentIdentity::with_identity_blocks( $content, $is_icon, ! $is_icon );
		}
		if ( $next !== $content ) {
			$params['content'] = $next;
		}

		return $this->save( $this->document_route( $input ), $params );
	}

	/**
	 * An icon or cover image has to be an image in the media library the
	 * user can see.
	 *
	 * @param int $attachment_id Attachment ID.
	 */
	private function invalid_image( int $attachment_id ): ?WP_Error {
		$attachment = get_post( $attachment_id );
		if ( ! $attachment instanceof WP_Post || 'attachment' !== $attachment->post_type || ! current_user_can( 'read_post', $attachment_id ) ) {
			return new WP_Error(
				'cortext_image_not_found',
				__( 'Couldn\'t find that image in the media library.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		if ( ! wp_attachment_is_image( $attachment ) ) {
			return new WP_Error(
				'cortext_not_an_image',
				__( 'Couldn\'t use that file: it isn\'t an image.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		return null;
	}

	/**
	 * Publishes the collections the document shows, then the document. A
	 * collection that isn't public shows nothing on the site, so the
	 * document would go public with empty views. Every collection is checked
	 * before anything changes. Like the editor, it doesn't publish drafts,
	 * which are untitled, or documents that live only in collections.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function publish_document( array $input ) {
		$id   = (int) $input['id'];
		$post = self::document( $id );
		if ( is_wp_error( $post ) ) {
			return $post;
		}

		$error = DocumentWriteGuard::read_only_error( $post );
		if ( null !== $error ) {
			return $error;
		}

		if ( Documents::KIND_ROW === Documents::kind_for_document( $post ) ) {
			return new WP_Error(
				'cortext_row_not_published',
				__( 'Couldn\'t publish this document: documents that live only in collections don\'t have a public page yet.', 'cortext' ),
				array( 'status' => 409 )
			);
		}

		if ( 'draft' === $post->post_status ) {
			return new WP_Error(
				'cortext_draft_not_published',
				__( 'Couldn\'t publish this document: give it a title first.', 'cortext' ),
				array( 'status' => 409 )
			);
		}

		$collections = $this->collections_to_publish( $post );
		if ( is_wp_error( $collections ) ) {
			return $collections;
		}

		foreach ( $collections as $collection_id ) {
			$published = Abilities::dispatch( 'POST', self::DOCUMENTS_ROUTE . "/{$collection_id}", array( 'status' => 'publish' ) );
			if ( is_wp_error( $published ) ) {
				return self::collections_not_published();
			}
		}

		$result = $this->set_status( $id, 'publish' );

		return is_wp_error( $result ) ? $result : $result + array( 'collections' => $collections );
	}

	/**
	 * Makes a public document private. A document that isn't public stays
	 * as it is, so a draft keeps following its title.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function unpublish_document( array $input ) {
		$id   = (int) $input['id'];
		$post = self::document( $id );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		if ( 'publish' !== $post->post_status ) {
			return ( ( new Documents() )->format_document( $post ) ?? array( 'id' => $id ) ) + self::status_of( $id );
		}

		return $this->set_status( $id, 'private' );
	}

	/**
	 * The Cortext document with this ID. The documents route only answers for
	 * documents, so checking here keeps other posts' collections and status
	 * untouched.
	 *
	 * @param int $id Post ID.
	 * @return WP_Post|WP_Error
	 */
	private static function document( int $id ) {
		$post = get_post( $id );
		if ( ! $post instanceof WP_Post || Document::POST_TYPE !== $post->post_type ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		return $post;
	}

	/**
	 * Saves a document's status through the documents route.
	 *
	 * @param int    $id     Document ID.
	 * @param string $status New status.
	 * @return array<string,mixed>|WP_Error
	 */
	private function set_status( int $id, string $status ) {
		$result = $this->save( self::DOCUMENTS_ROUTE . "/{$id}", array( 'status' => $status ) );

		return is_wp_error( $result ) ? $result : $result + self::status_of( $id );
	}

	/**
	 * Status and address of a document.
	 *
	 * @param int $id Document ID.
	 * @return array{status: string, link: string}
	 */
	private static function status_of( int $id ): array {
		return array(
			'status' => (string) get_post_status( $id ),
			'link'   => (string) get_permalink( $id ),
		);
	}

	/**
	 * The collections a document shows that aren't public yet, or the error
	 * that keeps it from being published. A block pointing at something that
	 * isn't a collection, or no longer exists, shows nothing and is left out.
	 *
	 * @param WP_Post $post Document to publish.
	 * @return int[]|WP_Error
	 */
	private function collections_to_publish( WP_Post $post ) {
		$ids = array();
		foreach ( DataView::collection_ids_in( $post->post_content ) as $collection_id ) {
			$collection = get_post( $collection_id );
			if ( $collection_id === (int) $post->ID || ! $collection instanceof WP_Post || ! Document::is_collection_post( $collection ) ) {
				continue;
			}

			if ( Documents::STATUS_ARCHIVED === $collection->post_status ) {
				return new WP_Error(
					'cortext_collection_archived',
					__( 'Couldn\'t publish this document because it references an archived collection. Unarchive the collection first.', 'cortext' ),
					array(
						'status'     => 409,
						'collection' => $collection_id,
					)
				);
			}

			if ( 'publish' === $collection->post_status ) {
				continue;
			}

			if ( null !== DocumentWriteGuard::read_only_error( $collection ) || ! current_user_can( 'edit_post', $collection_id ) ) {
				return self::collections_not_published();
			}

			$ids[] = $collection_id;
		}

		return $ids;
	}

	private static function collections_not_published(): WP_Error {
		return new WP_Error(
			'cortext_collections_not_published',
			__( 'Couldn\'t publish the collections this document references. The document wasn\'t published.', 'cortext' ),
			array( 'status' => 409 )
		);
	}

	/**
	 * Locks or unlocks through the document routes.
	 *
	 * @param int  $id     Document ID.
	 * @param bool $locked Whether to lock it.
	 * @return array<string,mixed>|WP_Error
	 */
	private function set_locked( int $id, bool $locked ) {
		$result = Abilities::dispatch( 'POST', "/cortext/v1/documents/{$id}/" . ( $locked ? 'freeze' : 'unfreeze' ) );
		if ( is_wp_error( $result ) ) {
			return $result;
		}

		$document = ( new Documents() )->format_document( get_post( $id ) ) ?? array( 'id' => $id );

		return $document + array( 'locked' => $locked );
	}

	/**
	 * Reads the favorites and saves them with the document added or removed,
	 * through the favorites route, so its checks and its handling of hidden
	 * favorites stay the only ones.
	 *
	 * @param int  $id       Document ID.
	 * @param bool $favorite Whether it should be a favorite.
	 * @return array{favorites: array<int,mixed>}|WP_Error
	 */
	private function set_favorite( int $id, bool $favorite ) {
		$current = Abilities::dispatch( 'GET', '/cortext/v1/favorites' );
		if ( is_wp_error( $current ) ) {
			return $current;
		}

		$ids = array_map( 'intval', array_column( $current['favorites'], 'id' ) );
		if ( in_array( $id, $ids, true ) === $favorite ) {
			return array( 'favorites' => $current['favorites'] );
		}

		$ids   = $favorite ? array_merge( $ids, array( $id ) ) : array_values( array_diff( $ids, array( $id ) ) );
		$saved = Abilities::dispatch(
			'PUT',
			'/cortext/v1/favorites',
			array(
				'favorites' => array_map(
					static fn( int $favorite_id ): array => array( 'id' => $favorite_id ),
					$ids
				),
			)
		);

		return is_wp_error( $saved ) ? $saved : array( 'favorites' => $saved['favorites'] );
	}

	/**
	 * A document can only go under a live Cortext page. Core accepts any post
	 * as parent, and the sidebar wouldn't show the result.
	 *
	 * @param int $parent_id Parent ID, 0 for the top level.
	 */
	private function invalid_parent( int $parent_id ): ?WP_Error {
		if ( 0 === $parent_id ) {
			return null;
		}

		$parent = get_post( $parent_id );
		if ( ! $parent instanceof WP_Post || ! post_type_supports( $parent->post_type, 'cortext-document' ) || ! self::is_active( $parent_id ) ) {
			return new WP_Error(
				'cortext_parent_not_found',
				__( 'Couldn\'t find the document to put it under.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		// Collections and the documents in them are leaves in the tree.
		if ( Documents::KIND_PAGE !== Documents::kind_for_document( $parent ) ) {
			return new WP_Error(
				'cortext_invalid_parent',
				__( 'Couldn\'t put the document there: collections and the documents in them can\'t hold other documents.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		return null;
	}

	/**
	 * Property values are accepted only under the keys the documents route
	 * saves for the given collections: the settable properties of each one
	 * the user can edit. The route would otherwise save other post meta it
	 * exposes, or skip calculated properties without saying so.
	 *
	 * @param array<string,mixed> $properties  Property values by key.
	 * @param WP_Post[]           $collections Collections the document shows.
	 */
	private function invalid_properties( array $properties, array $collections ): ?WP_Error {
		$settable = array_flip( Document::field_meta_keys_for_collections( $collections ) );
		$types    = array();
		foreach ( $collections as $collection ) {
			foreach ( Document::collection_field_ids( (int) $collection->ID ) as $field_id ) {
				$types[ "field-{$field_id}" ] = (string) get_post_meta( $field_id, 'type', true );
			}
		}

		foreach ( array_keys( $properties ) as $key ) {
			if ( isset( $settable[ $key ] ) ) {
				continue;
			}

			if ( FieldTypeRegistry::is_computed( $types[ $key ] ?? '' ) ) {
				return new WP_Error(
					'cortext_calculated_property',
					/* translators: %s: property key, such as field-12. */
					sprintf( __( 'Couldn\'t save the properties: "%s" is set automatically and can\'t be changed.', 'cortext' ), $key ),
					array(
						'status' => 400,
						'key'    => $key,
					)
				);
			}

			if ( isset( $types[ $key ] ) ) {
				return new WP_Error(
					'cortext_field_collection_forbidden',
					/* translators: %s: property key, such as field-12. */
					sprintf( __( 'Couldn\'t save the properties: you can\'t edit the collection "%s" belongs to.', 'cortext' ), $key ),
					array(
						'status' => rest_authorization_required_code(),
						'key'    => $key,
					)
				);
			}

			return new WP_Error(
				'cortext_unknown_property',
				/* translators: %s: property key, such as field-12. */
				sprintf( __( 'Couldn\'t save the properties: "%s" isn\'t a property of this document\'s collections.', 'cortext' ), $key ),
				array(
					'status' => 400,
					'key'    => $key,
				)
			);
		}

		return null;
	}

	/**
	 * Whether the document is live: not archived or in Trash.
	 *
	 * @param int $id Document ID.
	 */
	private static function is_active( int $id ): bool {
		return in_array( get_post_status( $id ), Documents::DEFAULT_STATUSES, true );
	}

	/**
	 * Registers one write ability in the Cortext category.
	 *
	 * @param string              $name          Ability name.
	 * @param string              $label         Ability label.
	 * @param string              $description   Ability description.
	 * @param array<string,mixed> $input_schema  Input schema.
	 * @param array<string,mixed> $output_schema Output schema.
	 * @param string              $execute       Method that runs it.
	 * @param string              $permission    Method that checks permission.
	 * @param array<string,mixed> $meta          Annotations and REST exposure.
	 */
	private function add( string $name, string $label, string $description, array $input_schema, array $output_schema, string $execute, string $permission, array $meta ): void {
		wp_register_ability(
			$name,
			array(
				'label'               => $label,
				'description'         => $description,
				'category'            => Abilities::CATEGORY,
				'input_schema'        => $input_schema,
				'output_schema'       => $output_schema,
				'execute_callback'    => array( $this, $execute ),
				'permission_callback' => array( $this, $permission ),
				'meta'                => $meta,
			)
		);
	}

	/**
	 * Route of the document the input points at.
	 *
	 * @param array<string,mixed> $input Ability input.
	 */
	private function document_route( array $input ): string {
		return self::DOCUMENTS_ROUTE . '/' . (int) $input['id'];
	}

	/**
	 * Saves through the documents route and returns the document in the
	 * shape `cortext/search-documents` lists it.
	 *
	 * @param string              $route  Documents route, with an ID to update.
	 * @param array<string,mixed> $params Body params.
	 * @return array<string,mixed>|WP_Error
	 */
	private function save( string $route, array $params ) {
		$result = Abilities::dispatch( 'POST', $route, $params );
		if ( is_wp_error( $result ) ) {
			return $result;
		}

		$id = (int) $result['id'];

		return ( new Documents() )->format_document( get_post( $id ) ) ?? array( 'id' => $id );
	}
}
