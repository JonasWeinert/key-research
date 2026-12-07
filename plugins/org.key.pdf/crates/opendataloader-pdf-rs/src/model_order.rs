//! PP-DocLayoutV4 reading order from its two order heads, ported from Hugging Face transformers'
//! `PPDocLayoutV4ImageProcessor._decode_reading_order` (transformers 5.25,
//! `image_processing_pp_doclayout_v4.py`, Apache-2.0), which follows PaddleX.
//!
//! `relative[i][j] > 0`: i is read before j (antisymmetric). `successor[i][j] > 0`: j directly
//! follows i (diagonal masked to -1e4). Both are restricted to the kept boxes, row-major n x n.

use std::collections::HashMap;

/// The 0-based reading rank of every box.
pub fn reading_order(relative: &[f32], successor: &[f32], n: usize) -> Vec<usize> {
    if n <= 1 {
        return vec![0; n];
    }
    // Edges in row-major insertion order, as the reference builds its dict.
    let mut edges: Vec<((usize, usize), f32)> = Vec::new();
    for i in 0..n {
        for j in 0..n {
            if i != j && successor[i * n + j] > 0.0 {
                edges.push(((i, j), successor[i * n + j]));
            }
        }
    }
    let dag = remove_cycles(n, edges);
    let components = connected_components(n, &dag);

    let mut scores = vec![0f32; n * n];
    for i in 0..n {
        for j in 0..n {
            scores[i * n + j] = if i == j { 0.0 } else { sigmoid(relative[i * n + j]) };
        }
    }
    // Votes for "someone is read before me": low means early.
    let votes: Vec<f32> = (0..n).map(|j| (0..n).map(|i| scores[i * n + j]).sum()).collect();

    let mut ordered: Vec<Vec<usize>> = Vec::new();
    for component in components {
        if component.len() == 1 {
            ordered.push(component);
            continue;
        }
        let local: HashMap<usize, usize> = component.iter().enumerate().map(|(l, &g)| (g, l)).collect();
        let local_edges: Vec<(usize, usize)> = dag
            .iter()
            .filter_map(|(i, j)| Some((*local.get(i)?, *local.get(j)?)))
            .collect();
        let m = component.len();
        let mut local_scores = vec![0f32; m * m];
        for (a, &ga) in component.iter().enumerate() {
            for (b, &gb) in component.iter().enumerate() {
                local_scores[a * m + b] = scores[ga * n + gb];
            }
        }
        let order = topological_sort(m, &local_edges, &local_scores);
        ordered.push(order.into_iter().map(|l| component[l]).collect());
    }
    let mean = |c: &Vec<usize>| c.iter().map(|&i| votes[i]).sum::<f32>() / c.len() as f32;
    // Stable sort, as Python's list.sort.
    ordered.sort_by(|a, b| mean(a).total_cmp(&mean(b)));

    let mut ranks = vec![0; n];
    for (rank, node) in ordered.into_iter().flatten().enumerate() {
        ranks[node] = rank;
    }
    ranks
}

fn sigmoid(x: f32) -> f32 {
    let e = (-x.abs()).exp();
    if x >= 0.0 {
        1.0 / (1.0 + e)
    } else {
        e / (1.0 + e)
    }
}

/// Drops the weakest edge of the first DFS cycle until none is left.
fn remove_cycles(n: usize, mut edges: Vec<((usize, usize), f32)>) -> Vec<(usize, usize)> {
    loop {
        let pairs: Vec<(usize, usize)> = edges.iter().map(|(e, _)| *e).collect();
        let Some(cycle) = find_cycle(n, &pairs) else {
            return pairs;
        };
        let weight = |e: (usize, usize)| edges.iter().find(|(x, _)| *x == e).map(|(_, w)| *w).unwrap();
        let mut weakest = (cycle[0], cycle[1 % cycle.len()]);
        for k in 0..cycle.len() {
            let e = (cycle[k], cycle[(k + 1) % cycle.len()]);
            if weight(e) < weight(weakest) {
                weakest = e;
            }
        }
        edges.retain(|(e, _)| *e != weakest);
    }
}

fn find_cycle(n: usize, edges: &[(usize, usize)]) -> Option<Vec<usize>> {
    let mut graph = vec![Vec::new(); n];
    for &(s, t) in edges {
        graph[s].push(t);
    }
    let mut visited = vec![false; n];
    let mut on_path = vec![false; n];
    fn visit(
        node: usize,
        graph: &[Vec<usize>],
        visited: &mut [bool],
        on_path: &mut [bool],
        path: &mut Vec<usize>,
    ) -> Option<Vec<usize>> {
        visited[node] = true;
        on_path[node] = true;
        path.push(node);
        for &next in &graph[node] {
            if !visited[next] {
                if let Some(cycle) = visit(next, graph, visited, on_path, path) {
                    return Some(cycle);
                }
            } else if on_path[next] {
                let at = path.iter().position(|&p| p == next).unwrap();
                return Some(path[at..].to_vec());
            }
        }
        path.pop();
        on_path[node] = false;
        None
    }
    for node in 0..n {
        if !visited[node] {
            let mut path = Vec::new();
            if let Some(cycle) = visit(node, &graph, &mut visited, &mut on_path, &mut path) {
                return Some(cycle);
            }
        }
    }
    None
}

/// Components of the undirected view, labelled in order of their lowest node (as SciPy does).
fn connected_components(n: usize, edges: &[(usize, usize)]) -> Vec<Vec<usize>> {
    let mut parent: Vec<usize> = (0..n).collect();
    fn find(p: &mut [usize], x: usize) -> usize {
        let mut r = x;
        while p[r] != r {
            r = p[r];
        }
        let mut c = x;
        while p[c] != r {
            let next = p[c];
            p[c] = r;
            c = next;
        }
        r
    }
    for &(a, b) in edges {
        let (ra, rb) = (find(&mut parent, a), find(&mut parent, b));
        if ra != rb {
            parent[ra.max(rb)] = ra.min(rb);
        }
    }
    let mut label: HashMap<usize, usize> = HashMap::new();
    let mut components: Vec<Vec<usize>> = Vec::new();
    for node in 0..n {
        let root = find(&mut parent, node);
        let index = *label.entry(root).or_insert_with(|| {
            components.push(Vec::new());
            components.len() - 1
        });
        components[index].push(node);
    }
    components
}

/// Kahn's sort; among ready nodes the one with the highest summed "read before" score wins.
fn topological_sort(n: usize, edges: &[(usize, usize)], scores: &[f32]) -> Vec<usize> {
    let mut in_degree = vec![0usize; n];
    let mut graph = vec![Vec::new(); n];
    for &(i, j) in edges {
        graph[i].push(j);
        in_degree[j] += 1;
    }
    let mut candidates: Vec<usize> = (0..n).filter(|&k| in_degree[k] == 0).collect();
    let mut order = Vec::new();
    while !candidates.is_empty() {
        let best = if candidates.len() == 1 {
            candidates[0]
        } else {
            let mut best: Option<(usize, f32)> = None;
            for &c in &candidates {
                let score: f32 = candidates.iter().filter(|&&o| o != c).map(|&o| scores[c * n + o]).sum();
                if best.is_none_or(|(b, s)| score > s || (score == s && c < b)) {
                    best = Some((c, score));
                }
            }
            best.unwrap().0
        };
        candidates.retain(|&c| c != best);
        order.push(best);
        for &next in &graph[best] {
            in_degree[next] -= 1;
            if in_degree[next] == 0 {
                candidates.push(next);
            }
        }
    }
    if order.len() < n {
        let seen: std::collections::HashSet<usize> = order.iter().copied().collect();
        order.extend((0..n).filter(|k| !seen.contains(k)));
    }
    order
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chain_follows_successors() {
        // 0 -> 2 -> 1, relative agrees.
        let n = 3;
        let mut successor = vec![-5.0; 9];
        let mut relative = vec![0.0; 9];
        successor[0 * 3 + 2] = 4.0;
        successor[2 * 3 + 1] = 4.0;
        let rank = [0, 2, 1];
        for i in 0..3 {
            for j in 0..3 {
                relative[i * 3 + j] = if rank[i] < rank[j] { 5.0 } else if rank[i] > rank[j] { -5.0 } else { 0.0 };
            }
        }
        assert_eq!(reading_order(&relative, &successor, n), vec![0, 2, 1]);
    }

    #[test]
    fn components_by_votes() {
        // No successor edges: three singletons ordered purely by relative votes (2, 0, 1).
        let n = 3;
        let successor = vec![-5.0; 9];
        let rank = [1, 2, 0];
        let mut relative = vec![0.0; 9];
        for i in 0..3 {
            for j in 0..3 {
                relative[i * 3 + j] = if rank[i] < rank[j] { 5.0 } else if rank[i] > rank[j] { -5.0 } else { 0.0 };
            }
        }
        assert_eq!(reading_order(&relative, &successor, n), vec![1, 2, 0]);
    }

    #[test]
    fn cycle_loses_weakest_edge() {
        // 0 -> 1 (strong), 1 -> 0 (weak): the weak edge goes.
        let mut successor = vec![-5.0; 4];
        successor[1] = 6.0;
        successor[2] = 1.0;
        let relative = vec![0.0, 3.0, -3.0, 0.0];
        assert_eq!(reading_order(&relative, &successor, 2), vec![0, 1]);
    }
}
