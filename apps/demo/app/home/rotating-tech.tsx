'use client'

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { useEffect, useState } from 'react'
import { techs, type TechId } from '@/lib/stack'
import { StackIcon } from './stack-icon'

/** The headline's word: each framework in the library in turn, with its icon. */
export function RotatingTech({ ids }: { ids: TechId[] }) {
  const [index, setIndex] = useState(0)
  const reduced = useReducedMotion()
  useEffect(() => {
    if (reduced || ids.length < 2) return
    const timer = setInterval(() => setIndex((at) => (at + 1) % ids.length), 2200)
    return () => clearInterval(timer)
  }, [ids.length, reduced])
  const id = ids[index]
  return (
    // Its width follows the word (layout), so the line around it closes up rather than leaving room for the longest.
    <motion.span layout transition={{ duration: 0.28, ease: [0.2, 0.8, 0.2, 1] }} className="rotating-tech">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={id} className="rotating-tech-word"
          initial={{ y: '0.45em', opacity: 0, filter: 'blur(4px)' }} animate={{ y: 0, opacity: 1, filter: 'blur(0px)' }}
          exit={{ y: '-0.45em', opacity: 0, filter: 'blur(4px)' }} transition={{ duration: 0.28, ease: [0.2, 0.8, 0.2, 1] }}>
          <StackIcon id={id} size={40} />
          {techs[id].name}
        </motion.span>
      </AnimatePresence>
    </motion.span>
  )
}
