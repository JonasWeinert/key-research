//! Build a dense, ordered tree index from snapshot row positions.

/// One visible row in a nested view. `position` indexes the snapshot, while
/// `child_count` includes all direct children, including filtered-out ones.
#[derive(Debug, PartialEq, Eq)]
pub struct TreeRow {
    pub position: usize,
    pub depth: usize,
    pub child_count: usize,
    pub context: bool,
}

/// `order` contains every position exactly once, ordered as siblings should be.
/// `parents` and `matches` are indexed by snapshot position. A collapsed row
/// hides its descendants even when they match. Traversal is iterative so a deep
/// user-created tree does not exhaust the thread stack.
pub fn tree_index(
    order: &[usize],
    parents: &[Option<usize>],
    matches: &[bool],
    collapsed: &[bool],
) -> Vec<TreeRow> {
    assert_eq!(parents.len(), matches.len());
    assert_eq!(parents.len(), collapsed.len());
    assert_eq!(parents.len(), order.len());
    let mut children = vec![Vec::new(); parents.len()];
    let mut roots = Vec::new();
    for &position in order {
        if let Some(parent) = parents[position] {
            children[parent].push(position);
        } else {
            roots.push(position);
        }
    }
    // Walk bottom up once rather than walking each matching row's ancestors.
    let mut traversal = Vec::with_capacity(order.len());
    let mut pending = roots.clone();
    while let Some(position) = pending.pop() {
        traversal.push(position);
        pending.extend(children[position].iter().copied());
    }
    let mut included = matches.to_vec();
    for &position in traversal.iter().rev() {
        if included[position] {
            if let Some(parent) = parents[position] {
                included[parent] = true;
            }
        }
    }
    let mut result = Vec::new();
    let mut pending: Vec<_> = roots
        .into_iter()
        .rev()
        .map(|position| (position, 0))
        .collect();
    while let Some((position, depth)) = pending.pop() {
        if !included[position] {
            continue;
        }
        result.push(TreeRow {
            position,
            depth,
            child_count: children[position].len(),
            context: !matches[position],
        });
        if !collapsed[position] {
            pending.extend(
                children[position]
                    .iter()
                    .rev()
                    .map(|&child| (child, depth + 1)),
            );
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tree_order_retains_ancestors_and_counts_all_children() {
        // The order is already sorted for each sibling set, not depth first.
        let order = [4, 3, 1, 0, 2, 5];
        let parents = [None, Some(0), Some(0), Some(1), None, Some(2)];
        let matches = [false, false, false, true, true, false];
        let result = tree_index(&order, &parents, &matches, &[false; 6]);
        assert_eq!(
            result,
            vec![
                TreeRow {
                    position: 4,
                    depth: 0,
                    child_count: 0,
                    context: false
                },
                TreeRow {
                    position: 0,
                    depth: 0,
                    child_count: 2,
                    context: true
                },
                TreeRow {
                    position: 1,
                    depth: 1,
                    child_count: 1,
                    context: true
                },
                TreeRow {
                    position: 3,
                    depth: 2,
                    child_count: 0,
                    context: false
                },
            ]
        );
        let collapsed = [true, false, false, false, false, false];
        let result = tree_index(&order, &parents, &matches, &collapsed);
        assert_eq!(
            result.iter().map(|row| row.position).collect::<Vec<_>>(),
            [4, 0]
        );
        assert_eq!(result[1].child_count, 2);
        assert!(result[1].context);
    }

    #[test]
    fn tree_order_handles_wide_three_level_forest() {
        let n: usize = 50_000;
        let order: Vec<_> = (0..n).collect();
        // Five children per parent, capped at three levels.
        let parents: Vec<_> = (0..n)
            .map(|i| {
                let within_tree = i % 31;
                (within_tree != 0).then(|| i - within_tree + (within_tree - 1) / 5)
            })
            .collect();
        let result = tree_index(&order, &parents, &vec![true; n], &vec![false; n]);
        assert_eq!(result.len(), n);
        assert!(result.iter().all(|row| row.depth <= 2 && !row.context));
        assert_eq!(result[0].child_count, 5);
        assert_eq!(result[1].depth, 1);
        assert_eq!(result[1].child_count, 5);
        assert_eq!(result[2].depth, 2);
    }

    #[test]
    fn tree_order_handles_deep_hierarchies_without_recursion() {
        let n: usize = 50_000;
        let order: Vec<_> = (0..n).collect();
        let parents: Vec<_> = (0..n).map(|i| i.checked_sub(1)).collect();
        let mut matches = vec![false; n];
        matches[n - 1] = true;
        let result = tree_index(&order, &parents, &matches, &vec![false; n]);
        assert_eq!(result.len(), n);
        assert_eq!(result[n - 1].depth, n - 1);
        assert!(!result[n - 1].context);
        assert!(result[0].context);
    }
}
