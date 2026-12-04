# Paging or Dynamic Loading in the Library

The library does not page through entry or search results, either with page controls or by loading more on scroll.

## Why this is out of scope

The library is a place to search, not to browse the whole diary. It lists nothing until a search or filter is set, and the API returns at most `SEARCH_RESULT_CAP` (200) entries along with the total number of matches. When more match, the library says so and asks for a narrower search:

> Showing 200 of 1,432, so narrow your search

A search with more than 200 matches is better answered by adding search text or a filter than by reading further down the list. The cap bounds the size of a response however large the diary grows, and the virtualised list keeps the cost of showing it low.

Paging would add an offset or cursor to the search API and incremental fetching to the UI. It would also have to cope with relevance-ranked results changing order between pages as entries are added or edited.

## Prior requests

- #46: "Paging or dynamic loading for the library entry and search list"
