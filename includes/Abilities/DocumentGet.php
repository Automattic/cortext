<?php
/**
 * Ability that reads one document.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Abilities;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Documents\ContentText;
use Cortext\Fields\PropertyText;
use Cortext\PostType\Document;
use Cortext\Rest\RowsController;
use WP_Error;
use WP_Post;

/**
 * Returns a document with its property values and its content as text. The
 * other read abilities find documents; this one opens them.
 */
final class DocumentGet {

	public function register(): void {
		add_action( 'wp_abilities_api_init', array( $this, 'register_ability' ) );
	}

	public function register_ability(): void {
		$summary = array(
			'type'       => 'object',
			'properties' => array(
				'id'    => array( 'type' => 'integer' ),
				'title' => array( 'type' => 'string' ),
			),
		);

		wp_register_ability(
			'cortext/document-get',
			array(
				'label'               => __( 'Read a document', 'cortext' ),
				'description'         => __( 'Returns a document, or a collection\'s own page, with its property values and its content as text. Headings, lists, to-dos, code and links keep their Markdown marks. Mentions of other documents and collections shown in the content come in brackets with their ID, so they can be read too.', 'cortext' ),
				'category'            => Abilities::CATEGORY,
				'input_schema'        => array(
					'type'                 => 'object',
					'properties'           => array(
						'id' => array(
							'type'        => 'integer',
							'minimum'     => 1,
							'description' => __( 'ID of the document.', 'cortext' ),
						),
					),
					'required'             => array( 'id' ),
					'additionalProperties' => false,
				),
				'output_schema'       => array(
					'type'       => 'object',
					'properties' => array(
						'id'          => array( 'type' => 'integer' ),
						'title'       => array( 'type' => 'string' ),
						'path'        => array( 'type' => 'string' ),
						'parent'      => array( 'type' => 'integer' ),
						'status'      => array( 'type' => 'string' ),
						'collections' => array(
							'type'        => 'array',
							'items'       => $summary,
							'description' => __( 'Collections the document is in.', 'cortext' ),
						),
						'properties'  => array(
							'type'  => 'array',
							'items' => array(
								'type'       => 'object',
								'properties' => array(
									'key'   => array( 'type' => 'string' ),
									'label' => array( 'type' => 'string' ),
									'type'  => array( 'type' => 'string' ),
									'value' => array(
										'type'        => array( 'string', 'number', 'boolean', 'array', 'object', 'null' ),
										'description' => __( 'The stored value, in the format of the property\'s type. Null, or an empty text or list, when it has none.', 'cortext' ),
									),
									'text'  => array(
										'type'        => 'string',
										'description' => __( 'The value as people see it, such as the name of an option.', 'cortext' ),
									),
								),
							),
						),
						'content'     => array(
							'type'       => 'object',
							'properties' => array(
								'text' => array( 'type' => 'string' ),
							),
						),
					),
				),
				'execute_callback'    => array( $this, 'get_document' ),
				'permission_callback' => array( $this, 'can_read' ),
				'meta'                => Abilities::READ_ONLY,
			)
		);
	}

	/**
	 * Same gate as the other read abilities, which list what the user can edit.
	 *
	 * @param array<string,mixed> $input Ability input.
	 */
	public function can_read( array $input ): bool {
		return current_user_can( Document::CAPABILITY ) && current_user_can( 'edit_post', (int) $input['id'] );
	}

	/**
	 * Reads the document. Archived documents and the ones in Trash are left
	 * out, as in search.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function get_document( array $input ) {
		$post     = get_post( (int) $input['id'] );
		$document = $post instanceof WP_Post && Documents::is_live_status( $post->post_status )
			? ( new Documents() )->format_document( $post )
			: null;
		if ( null === $document ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		return array(
			'id'          => $document['id'],
			'title'       => $document['title'],
			'path'        => $document['path'],
			'parent'      => $document['parent'],
			'status'      => $post->post_status,
			'collections' => $this->collections_of( $post ),
			'properties'  => $this->properties_of( $post ),
			'content'     => array( 'text' => ContentText::for_document( $post ) ),
		);
	}

	/**
	 * Collections the document is in, without the ones the user can't read.
	 *
	 * @param WP_Post $post Document.
	 * @return array<int,array{id:int,title:string}>
	 */
	private function collections_of( WP_Post $post ): array {
		$documents   = new Documents();
		$collections = array();
		foreach ( $documents->find_visible_traits_for_document( $post ) as $collection ) {
			if ( current_user_can( 'read_post', $collection->ID ) ) {
				$collections[] = array(
					'id'    => $collection->ID,
					'title' => $documents->post_title( $collection ),
				);
			}
		}
		return $collections;
	}

	/**
	 * Property values, as the app reads them.
	 *
	 * @param WP_Post $post Document.
	 * @return array<int,array{key:string,label:string,type:string,value:mixed,text:string}>
	 */
	private function properties_of( WP_Post $post ): array {
		$properties = array();
		$values     = ( new RowsController() )->typed_values_for_row( $post, 'edit' );
		foreach ( $values['fields'] ?? array() as $field_id => $value ) {
			$properties[] = array(
				'key'   => "field-{$field_id}",
				'label' => get_post_field( 'post_title', $field_id ),
				'type'  => (string) get_post_meta( $field_id, 'type', true ),
				'value' => $value,
				'text'  => PropertyText::format( $value, PropertyText::config_for_field( $field_id ) ),
			);
		}
		return $properties;
	}
}
