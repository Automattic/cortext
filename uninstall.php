<?php
/**
 * Removes the saved secrets, like the Notion token, and the copy of the text
 * made for search, when Cortext is deleted. Documents and everything else stay.
 *
 * @package Cortext
 */

declare( strict_types=1 );

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

require_once __DIR__ . '/vendor/autoload.php';

\Cortext\SecretStore::delete_all();
// Without its secret the connection is no use, and versions before the store
// kept the token in it.
delete_metadata( 'user', 0, \Cortext\Notion\Connection::META_KEY, '', true );

\Cortext\Documents\SearchText::uninstall();
