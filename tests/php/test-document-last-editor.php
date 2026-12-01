<?php
/**
 * Tests for Cortext\PostType\DocumentLastEditor.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\PostType\Document;
use Cortext\PostType\DocumentLastEditor;
use WorDBless\BaseTestCase;

final class Test_Document_Last_Editor extends BaseTestCase {

	private DocumentLastEditor $last_editor;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		$this->last_editor = new DocumentLastEditor();
		$this->last_editor->register();
	}

	public function tear_down(): void {
		remove_action( 'save_post_' . Document::POST_TYPE, array( $this->last_editor, 'record' ) );
		parent::tear_down();
	}

	public function test_records_whoever_saves_the_document_last(): void {
		$author = $this->create_user( 'author' );
		$editor = $this->create_user( 'editor' );

		wp_set_current_user( $author );
		$post_id = $this->create_document( $author );
		$this->assertSame( $author, (int) get_post_meta( $post_id, DocumentLastEditor::META_KEY, true ) );

		wp_set_current_user( $editor );
		wp_update_post(
			array(
				'ID'         => $post_id,
				'post_title' => 'Edited',
			)
		);

		$post = get_post( $post_id );
		$this->assertSame( $editor, DocumentLastEditor::user_id( $post ) );
		$this->assertSame( $author, (int) $post->post_author );
	}

	public function test_saves_without_a_user_keep_the_last_editor(): void {
		$editor = $this->create_user( 'editor' );

		wp_set_current_user( $editor );
		$post_id = $this->create_document( $editor );

		wp_set_current_user( 0 );
		wp_update_post(
			array(
				'ID'         => $post_id,
				'post_title' => 'Imported',
			)
		);

		$this->assertSame( $editor, DocumentLastEditor::user_id( get_post( $post_id ) ) );
	}

	public function test_falls_back_to_the_author_when_nobody_saved_it(): void {
		$author = $this->create_user( 'author' );

		wp_set_current_user( 0 );
		$post_id = $this->create_document( $author );

		$this->assertSame( '', get_post_meta( $post_id, DocumentLastEditor::META_KEY, true ) );
		$this->assertSame( $author, DocumentLastEditor::user_id( get_post( $post_id ) ) );
	}

	public function test_ignores_other_post_types(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );

		$post_id = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_title'  => 'Blog post',
				'post_status' => 'draft',
			)
		);

		$this->assertSame( '', get_post_meta( $post_id, DocumentLastEditor::META_KEY, true ) );
	}

	private function create_document( int $author ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_title'  => 'Row',
				'post_status' => 'private',
				'post_author' => $author,
			)
		);
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_', false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}
}
